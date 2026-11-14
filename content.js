/**
 * content.js - Chrome Extension Content Script for Pocket Option
 * Injects WebSocket interceptor, orchestrates TimeframeBuffer, executes CottonCandyTAEngine,
 * and feeds the 60 FPS Canvas Overlay & HUD UI.
 */

(function () {
  console.log("[PO Cotton Candy HUD] Content script initializing...");

  // 1. Inject interceptor into MAIN world
  function injectMainWorldScript() {
    try {
      const script = document.createElement("script");
      script.src = chrome.runtime.getURL("injected_interceptor.js");
      script.onload = function () {
        this.remove();
      };
      (document.head || document.documentElement).appendChild(script);
      console.log("[PO Cotton Candy HUD] Main-world interceptor injected.");
    } catch (e) {
      console.error("[PO Cotton Candy HUD] Error injecting interceptor:", e);
    }
  }

  injectMainWorldScript();

  // State instances
  let timeframeBuffer = null;
  let overlayRenderer = null;
  let hudUI = null;

  let activeTimeframe = "15s"; // S15: 15-Second Heikin Ashi Bars
  let activeAsset = "EURUSD_otc";
  let preferredExpiry = "5s";  // 5-Second Expiry Trades
  let currentPrice = 0;
  let lastPrice = 0;

  // Execution delay state
  let executionEvent = null;
  let cooldownTimerStart = 0;
  let activeInteractedHoldLevel = null;

  // Simulation interval
  let simIntervalId = null;

  function normalizeAsset(name) {
    if (!name) return "";
    return String(name).replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  }

  /**
   * Initialize Engine & UI Components
   */
  function init() {
    timeframeBuffer = new (window.TimeframeBuffer || TimeframeBuffer)();
    overlayRenderer = new (window.OverlayRenderer || OverlayRenderer)();

    hudUI = new (window.HudUI || HudUI)({
      onTimeframeChange: (tf) => {
        activeTimeframe = tf;
        runAnalysis();
      },
      onExpiryChange: (exp) => {
        preferredExpiry = exp;
        runAnalysis();
      },
      onToggleRays: (on) => {
        overlayRenderer.showRays = on;
      },
      onToggleCombos: (on) => {
        overlayRenderer.showCombos = on;
      },
      onToggleBadges: (on) => {
        overlayRenderer.showBadges = on;
      },
      onToggleSimulation: (on) => {
        if (on) startSimulation();
        else stopSimulation();
      },
    });

    // Try mounting overlay and HUD
    attemptMount();

    // Listen for WebSocket packets forwarded by interceptor
    window.addEventListener("po_hud_packet", (event) => {
      const detail = event.detail;
      if (!detail) return;
      handlePacket(detail.type, detail.data);
    });

    window.addEventListener("message", (event) => {
      if (event.data && event.data.source === "PO_HUD_INTERCEPTOR") {
        handlePacket(event.data.type, event.data.data);
      }
    });

    // Start DOM price polling scanner for real-time broker synchronization
    pollBrokerDomPrice();

    // Start continuous 15-second Heikin Ashi clock ticker for second-by-second countdown updates (R1)
    startClockTicker();

    // On local testbed pages without active broker, seed default candles
    if (!window.location.hostname.includes("pocketoption") && !window.location.hostname.includes("po.")) {
      seedCandlesAroundPrice(1.0825);
    }
  }

  // Continuous 15-second Heikin Ashi candle clock update loop (every 100ms)
  let tickerIntervalId = null;
  function startClockTicker() {
    if (tickerIntervalId) clearInterval(tickerIntervalId);
    tickerIntervalId = setInterval(() => {
      if (currentPrice > 0 && timeframeBuffer && timeframeBuffer.getCount(activeTimeframe) > 0) {
        runAnalysis();
      }
    }, 100);
  }

  /**
   * Repeatedly attempt to mount until Pocket Option's canvas is available
   */
  function attemptMount() {
    hudUI.mount();

    let attempts = 0;
    const interval = setInterval(() => {
      attempts++;
      const mounted = overlayRenderer.mount();
      if (mounted || attempts > 30) {
        clearInterval(interval);
        if (mounted) {
          console.log("[PO Cotton Candy HUD] Overlay mounted successfully onto trading canvas.");
          runAnalysis();
        }
      }
    }, 1000);
  }

  /**
   * Process packets from Pocket Option's WebSocket
   */
  function handlePacket(type, data) {
    if (type === "TICK") {
      onTickReceived(data);
    } else if (type === "HISTORY") {
      if (data && data.candles) {
        timeframeBuffer.loadHistory(data.candles, activeTimeframe);
        runAnalysis();
      }
    } else if (type === "ASSET_CHANGE") {
      if (data && data.asset && normalizeAsset(data.asset) !== normalizeAsset(activeAsset)) {
        activeAsset = data.asset;
        window.dispatchEvent(new CustomEvent("po_hud_set_asset", { detail: { asset: activeAsset } }));
        timeframeBuffer.resetAll(data.asset);
        runAnalysis();
      }
    }
  }

  /**
   * Real-time tick ingestion
   */
  function onTickReceived(tick) {
    if (!tick || isNaN(tick.price)) return;

    // CRITICAL STABILITY FILTER: Pocket Option multiplexes ticks for 40+ watchlist symbols simultaneously.
    // Drop any tick that does not belong to the currently viewed broker asset.
    const tickAssetNorm = normalizeAsset(tick.asset);
    const activeAssetNorm = normalizeAsset(activeAsset);
    if (tickAssetNorm && activeAssetNorm && tickAssetNorm !== activeAssetNorm) {
      return;
    }

    const newPrice = Number(tick.price);

    // If price jumped significantly (>12%), user switched trading assets (e.g. from EURUSD 1.08 to Boeing 187)
    if (currentPrice > 0 && Math.abs(newPrice - currentPrice) / currentPrice > 0.12) {
      console.log(`[PO Cotton Candy HUD] Asset scale shift detected: ${currentPrice} -> ${newPrice}. Re-anchoring.`);
      timeframeBuffer.resetAll(activeAsset);
      seedCandlesAroundPrice(newPrice);
    } else if (timeframeBuffer.getCount(activeTimeframe) === 0) {
      seedCandlesAroundPrice(newPrice);
    }

    lastPrice = currentPrice;
    currentPrice = newPrice;

    const candleFinalized = timeframeBuffer.addTick(tick);

    // Check level interaction & 3-second Trade Delay cooldown
    checkLevelInteractions(currentPrice);

    // Run TA analysis on every tick or candle completion
    runAnalysis();
  }

  /**
   * Cotton Candy TA Analysis Cycle
   */
  function runAnalysis() {
    if (!timeframeBuffer || !overlayRenderer) return;

    try {
    const candles = timeframeBuffer.getCandles(activeTimeframe);
    const candles5m = timeframeBuffer.getCandles("5m");
    const candles1m = timeframeBuffer.getCandles("1m");

    const TA = window.CottonCandyTAEngine || CottonCandyTAEngine;

    // 1. Detect Hold Levels for active timeframe
    const holdLevels = TA.detectHoldLevels(candles, activeTimeframe);

    // 2. Detect Break Levels
    const breakLevels = TA.detectBreakLevels(candles, activeTimeframe);

    // 3. Detect Multi-Timeframe Combo Levels (5m + 1m)
    const hold5m = TA.detectHoldLevels(candles5m, "5m");
    const hold1m = TA.detectHoldLevels(candles1m, "1m");
    const rawComboLevels = TA.detectComboLevels(hold5m, hold1m, "5m", "1m");
    const comboLevels = TA.consolidateComboZones
      ? TA.consolidateComboZones(rawComboLevels)
      : rawComboLevels;

    // 4. Trend Architecture: Ladders & De-laddering
    const ladderStatus = TA.evaluateLadders
      ? TA.evaluateLadders(holdLevels, currentPrice)
      : null;

    // 5. Clean Focus Mode: Filter down to nearest 2-3 levels above and below
    const focusHoldLevels = TA.filterFocusLevels
      ? TA.filterFocusLevels(holdLevels, currentPrice, 3, 3)
      : holdLevels;

    // 6. Current Candle & Signals
    const currentCandle = timeframeBuffer.getCurrentCandle(activeTimeframe);
    const signals = currentCandle
      ? TA.generateSignals(currentCandle, holdLevels, comboLevels, 60)
      : [];

    // 7. Dynamic Expiry & Trade Decision Guidance
    const tradeGuidance = TA.generateTradeGuidance
      ? TA.generateTradeGuidance(
          currentCandle,
          currentPrice,
          holdLevels,
          comboLevels,
          breakLevels,
          ladderStatus,
          preferredExpiry,
          candles,
          Date.now() / 1000
        )
      : null;

    // 8. Update Execution Delay & Lifeline (Auto-dismiss after 4.5s)
    if (executionEvent) {
      const elapsed = (Date.now() - cooldownTimerStart) / 1000;
      if (elapsed > 4.5) {
        // Cooldown and lifeline expired cleanly
        executionEvent = null;
        activeInteractedHoldLevel = null;
      } else if (activeInteractedHoldLevel) {
        const updated = TA.evaluateExecutionDelay(
          executionEvent,
          currentPrice,
          elapsed,
          activeInteractedHoldLevel
        );
        if (updated) {
          if (updated.lifelineReversalAlert && !executionEvent.lifelineReversalAlert) {
            updated.lifelineTriggerTime = Date.now();
          }
          executionEvent = updated;
        }
      }
    }

    // Attach cooldown status to trade guidance if active
    if (tradeGuidance && executionEvent) {
      tradeGuidance.isCooldownActive = executionEvent.isCooldownActive;
      tradeGuidance.cooldownRemaining = executionEvent.cooldownRemainingSeconds;
      tradeGuidance.lifelineAlert = executionEvent.lifelineReversalAlert;
      tradeGuidance.lifelineDirection = executionEvent.lifelineDirection || null;
    }

    // 9. Update Overlay Renderer with Clean Focus levels and Trade Guidance
    overlayRenderer.updateData(
      candles,
      focusHoldLevels,
      breakLevels,
      comboLevels,
      signals,
      executionEvent,
      currentPrice,
      tradeGuidance
    );

    // 10. Update HUD UI with Trade Guidance and counts
    const untestedCount = holdLevels.filter((h) => h.status === "UNTESTED").length;
    const testedCount = holdLevels.filter((h) => h.status !== "UNTESTED").length;

    hudUI.updateState({
      asset: activeAsset,
      price: currentPrice,
      untested: untestedCount,
      tested: testedCount,
      combos: comboLevels.length,
      guidance: tradeGuidance,
      rawCandles: candles,
    });
    } catch (err) {
      console.error("[PO Cotton Candy HUD] Analysis cycle error:", err.message);
    }
  }

  /**
   * Monitor price touching Hold Levels to trigger 3-second Cooldown
   */
  function checkLevelInteractions(price) {
    if (!timeframeBuffer || !overlayRenderer || !overlayRenderer.showRays) return;
    const candles = timeframeBuffer.getCandles(activeTimeframe);
    const TA = window.CottonCandyTAEngine || CottonCandyTAEngine;
    const holdLevels = TA.detectHoldLevels(candles, activeTimeframe);

    for (const lvl of holdLevels) {
      if (lvl.status === "HARD_CLOSE_BROKEN") continue;

      // Exact touch or piercing into greedy body
      const isTouched =
        (lvl.type === "SUPPORT_HOLD" && price <= lvl.frontSideGreedy && price >= lvl.frontSideWick) ||
        (lvl.type === "RESISTANCE_HOLD" && price >= lvl.frontSideGreedy && price <= lvl.frontSideWick);

      if (isTouched && (!executionEvent || (!executionEvent.isCooldownActive && !executionEvent.lifelineReversalAlert))) {
        cooldownTimerStart = Date.now();
        activeInteractedHoldLevel = lvl;
        executionEvent = {
          levelId: lvl.id,
          levelPrice: lvl.frontSideGreedy,
          interactionType: "TOUCH",
          timestamp: Date.now(),
          cooldownRemainingSeconds: 3.0,
          isCooldownActive: true,
          lifelineReversalAlert: false,
        };

        // Charge Peak Meter
        hudUI.addPeakPoints(12);
        break;
      }
    }
  }

  /**
   * Seed baseline candles dynamically around the real detected market price
   */
  function seedCandlesAroundPrice(targetPrice) {
    const p0 = targetPrice && targetPrice > 0 ? Number(targetPrice) : 1.0825;
    const now = Math.floor(Date.now() / 1000);
    const mockCandles = [];
    let p = p0;
    const stepSize = p0 > 50 ? p0 * 0.0004 : 0.00015;

    for (let i = 120; i >= 0; i--) {
      const t = now - i * 60;
      const change = (Math.sin(i * 0.22) + (Math.random() - 0.49)) * stepSize;
      const open = p;
      const close = open + change;
      const high = Math.max(open, close) + Math.random() * (stepSize * 0.6);
      const low = Math.min(open, close) - Math.random() * (stepSize * 0.6);
      mockCandles.push({
        time: t,
        open,
        high,
        low,
        close,
        volume: 10 + Math.floor(Math.random() * 40),
      });
      p = close;
    }

    currentPrice = p;
    timeframeBuffer.loadHistory(mockCandles, "1m");
    timeframeBuffer.loadHistory(mockCandles, "5m");
    timeframeBuffer.loadHistory(mockCandles, "15s");
    timeframeBuffer.loadHistory(mockCandles, "5s");
    runAnalysis();
  }

  /**
   * DOM Price Scanner & Watcher
   * Reads the live price and active asset directly from Pocket Option's chart UI
   */
  function pollBrokerDomPrice() {
    setInterval(() => {
      // 1. Check if interceptor saved a recent tick to window
      if (window.__PO_HUD_LAST_TICK__ && window.__PO_HUD_LAST_TICK__.price) {
        const lastTick = window.__PO_HUD_LAST_TICK__;
        if (lastTick.price !== currentPrice) {
          onTickReceived(lastTick);
          return;
        }
      }

      // 2. Scan Pocket Option DOM for current price label
      try {
        const priceSelectors = [
          ".current-price",
          ".chart-price",
          ".current-quote",
          "[data-test='current-price']",
          ".deals-list__item-value",
        ];

        let foundPrice = null;
        for (const sel of priceSelectors) {
          const el = document.querySelector(sel);
          if (el && el.textContent) {
            const num = parseFloat(el.textContent.replace(/[^0-9.]/g, ""));
            if (!isNaN(num) && num > 0) {
              foundPrice = num;
              break;
            }
          }
        }

        // Scan chart SVG or text elements if selector didn't catch it
        if (!foundPrice) {
          const textElements = Array.from(document.querySelectorAll("span, div, text"));
          for (let i = textElements.length - 1; i >= Math.max(0, textElements.length - 80); i--) {
            const txt = textElements[i].textContent?.trim();
            if (txt && /^\d{2,6}\.\d{2,5}$/.test(txt)) {
              const parsed = parseFloat(txt);
              if (!isNaN(parsed) && parsed > 0) {
                foundPrice = parsed;
                break;
              }
            }
          }
        }

        // Check active asset name
        const assetEl = document.querySelector(".current-symbol, .asset-select, .btn-select-asset");
        if (assetEl && assetEl.textContent) {
          const txt = assetEl.textContent.trim().replace(/\s+/g, "_");
          if (txt && txt.length > 2 && normalizeAsset(txt) !== normalizeAsset(activeAsset)) {
            console.log(`[PO Cotton Candy HUD] Broker active asset switched: ${activeAsset} -> ${txt}`);
            activeAsset = txt;
            window.dispatchEvent(new CustomEvent("po_hud_set_asset", { detail: { asset: activeAsset } }));
            timeframeBuffer.resetAll(activeAsset);
            runAnalysis();
          }
        }

        if (foundPrice && Math.abs(foundPrice - currentPrice) > 0.00001) {
          onTickReceived({
            asset: activeAsset,
            price: foundPrice,
            timestamp: Date.now() / 1000,
            volume: 1,
          });
        }
      } catch (err) {}
    }, 500);
  }

  /**
   * Simulated live feed for local testing or demo
   */
  function startSimulation() {
    if (simIntervalId) return;
    console.log("[PO Cotton Candy HUD] Simulation mode activated.");
    let p = currentPrice || 1.0825;

    simIntervalId = setInterval(() => {
      const step = (Math.random() - 0.495) * 0.00008;
      p += step;
      onTickReceived({
        asset: activeAsset,
        price: p,
        timestamp: Date.now() / 1000,
        volume: 1,
      });
    }, 250);
  }

  function stopSimulation() {
    if (simIntervalId) {
      clearInterval(simIntervalId);
      simIntervalId = null;
      console.log("[PO Cotton Candy HUD] Simulation mode stopped.");
    }
  }

  // Start after DOM is ready
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
