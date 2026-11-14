/**
 * overlay_renderer.js - 60 FPS Canvas HUD Overlay Renderer (Browser Native)
 * Aligns transparent HUD canvas directly over Pocket Option broker canvas.
 * Sets CSS pointer-events: none for completely non-invasive broker execution.
 */

(function (global) {
  class OverlayRenderer {
    constructor() {
      this.overlayCanvas = null;
      this.ctx = null;
      this.brokerCanvas = null;
      this.resizeObserver = null;
      this.animFrameId = null;

      // Data state
      this.candles = [];
      this.holdLevels = [];
      this.breakLevels = [];
      this.comboLevels = [];
      this.activeSignals = [];
      this.executionEvent = null;
      this.currentPrice = 0;

      // UI Display toggles - Cotton Candy DS rays disabled; clean Heikin Ashi mode
      this.showRays = false;
      this.showCombos = false;
      this.showBadges = true;
      this.showCooldown = false;

      this.renderLoop = this.renderLoop.bind(this);
    }

    /**
     * Find Pocket Option trading canvas and mount transparent overlay
     */
    mount() {
      const target = this.findBrokerCanvas();
      if (!target) return false;

      this.brokerCanvas = target;
      this.createOverlayCanvas();
      this.syncCanvasDimensions();

      this.resizeObserver = new ResizeObserver(() => {
        this.syncCanvasDimensions();
      });
      this.resizeObserver.observe(this.brokerCanvas);
      if (this.brokerCanvas.parentElement) {
        this.resizeObserver.observe(this.brokerCanvas.parentElement);
      }

      window.addEventListener("resize", () => this.syncCanvasDimensions());
      this.startLoop();
      return true;
    }

    /**
     * Scan DOM for Pocket Option canvas
     */
    findBrokerCanvas() {
      const selectors = [
        ".chart-container canvas",
        "#chart-area canvas",
        "#chart canvas",
        ".trading-chart canvas",
        ".chart-holder canvas",
        ".content-chart canvas",
      ];

      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (el && el.clientWidth > 200 && el.clientHeight > 200) {
          return el;
        }
      }

      // Fallback: Search all canvas elements and pick the largest one
      const allCanvases = Array.from(document.querySelectorAll("canvas"));
      let largest = null;
      let maxArea = 0;

      for (const c of allCanvases) {
        if (c.id === "cotton-candy-hud-canvas") continue;
        const area = c.clientWidth * c.clientHeight;
        if (area > maxArea && c.clientWidth > 300 && c.clientHeight > 200) {
          maxArea = area;
          largest = c;
        }
      }

      return largest;
    }

    /**
     * Create and position overlay canvas with pointer-events: none
     */
    createOverlayCanvas() {
      if (this.overlayCanvas) return;

      const canvas = document.createElement("canvas");
      canvas.id = "cotton-candy-hud-canvas";
      canvas.style.position = "absolute";
      canvas.style.pointerEvents = "none"; // CRITICAL: 0 interference with broker buttons/orders
      canvas.style.zIndex = "99999";
      canvas.style.top = "0px";
      canvas.style.left = "0px";
      canvas.style.backgroundColor = "transparent";

      if (this.brokerCanvas && this.brokerCanvas.parentElement) {
        this.brokerCanvas.parentElement.style.position = "relative";
        this.brokerCanvas.parentElement.appendChild(canvas);
      } else {
        document.body.appendChild(canvas);
      }

      this.overlayCanvas = canvas;
      this.ctx = canvas.getContext("2d");
    }

    /**
     * Synchronize position and pixel resolution with broker canvas
     */
    syncCanvasDimensions() {
      if (!this.overlayCanvas || !this.brokerCanvas) return;

      const rect = this.brokerCanvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;

      this.overlayCanvas.style.top = `${this.brokerCanvas.offsetTop || 0}px`;
      this.overlayCanvas.style.left = `${this.brokerCanvas.offsetLeft || 0}px`;
      this.overlayCanvas.style.width = `${rect.width}px`;
      this.overlayCanvas.style.height = `${rect.height}px`;

      this.overlayCanvas.width = Math.floor(rect.width * dpr);
      this.overlayCanvas.height = Math.floor(rect.height * dpr);

      if (this.ctx) {
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.ctx.scale(dpr, dpr);
      }
    }

    updateData(
      candles,
      holdLevels,
      breakLevels,
      comboLevels,
      signals,
      executionEvent,
      currentPrice,
      tradeGuidance
    ) {
      this.candles = candles || [];
      this.holdLevels = holdLevels || [];
      this.breakLevels = breakLevels || [];
      this.comboLevels = comboLevels || [];
      this.activeSignals = signals || [];
      this.executionEvent = executionEvent;
      this.currentPrice = currentPrice;
      this.tradeGuidance = tradeGuidance || null;
    }

    startLoop() {
      if (!this.animFrameId) {
        this.animFrameId = requestAnimationFrame(this.renderLoop);
      }
    }

    renderLoop() {
      this.render();
      this.animFrameId = requestAnimationFrame(this.renderLoop);
    }

    /**
     * Calculate visible price bounds from candles
     */
    getBounds(w, h) {
      let minP = Infinity;
      let maxP = -Infinity;

      if (this.candles.length > 0) {
        const recent = this.candles.slice(-80);
        for (const c of recent) {
          // If price differs by >15% from active price, it belongs to a different asset scale
          if (this.currentPrice > 0 && Math.abs(c.close - this.currentPrice) / this.currentPrice > 0.15) {
            continue;
          }
          if (c.low < minP) minP = c.low;
          if (c.high > maxP) maxP = c.high;
        }
      }

      if (this.currentPrice > 0) {
        if (this.currentPrice < minP) minP = this.currentPrice;
        if (this.currentPrice > maxP) maxP = this.currentPrice;
      }

      if (minP === Infinity || maxP === -Infinity || minP === maxP) {
        minP = this.currentPrice > 0 ? this.currentPrice * 0.998 : 1.0;
        maxP = this.currentPrice > 0 ? this.currentPrice * 1.002 : 1.01;
      }

      const margin = (maxP - minP) * 0.08;
      return {
        minPrice: minP - margin,
        maxPrice: maxP + margin,
        startTime: 0,
        endTime: 0,
        width: w,
        height: h,
      };
    }

    /**
     * Map price to Y coordinate
     */
    priceToY(price, bounds, padding = 30) {
      const range = bounds.maxPrice - bounds.minPrice;
      if (range <= 0) return bounds.height / 2;
      const norm = (bounds.maxPrice - price) / range;
      return padding + norm * (bounds.height - padding * 2);
    }

    /**
     * Main Render Frame
     */
    render() {
      if (!this.overlayCanvas || !this.ctx) return;
      const ctx = this.ctx;
      const w = this.overlayCanvas.clientWidth;
      const h = this.overlayCanvas.clientHeight;

      ctx.clearRect(0, 0, w, h);
      if (w < 50 || h < 50) return;

      const bounds = this.getBounds(w, h);

      // 1. Render Multi-Timeframe Combo Level Zones
      if (this.showCombos) {
        this.renderComboLevels(ctx, bounds);
      }

      // 2. Render Hold Levels (Greedy ray, Extreme wick ray, Backside hold)
      if (this.showRays) {
        this.renderHoldLevels(ctx, bounds);
        this.renderBreakLevels(ctx, bounds);
      }

      // 3. Render Current Market Price Line
      if (this.currentPrice > 0) {
        this.renderCurrentPriceLine(ctx, bounds);
      }

      // 4. Render Active Heikin Ashi Trade Guidance (Only when PREPARE or EXECUTE_NOW is active and timer > 0)
      if (this.showBadges) {
        if (
          this.tradeGuidance &&
          this.tradeGuidance.hasSetup &&
          (this.tradeGuidance.action === "PREPARE" || this.tradeGuidance.action === "EXECUTE_NOW")
        ) {
          const rem = this.tradeGuidance.windowRemaining !== undefined ? this.tradeGuidance.windowRemaining : (this.tradeGuidance.countdown !== undefined ? this.tradeGuidance.countdown : 0);
          const cnt = this.tradeGuidance.countdown !== undefined ? this.tradeGuidance.countdown : (this.tradeGuidance.leadSeconds !== undefined ? this.tradeGuidance.leadSeconds : 0);
          const isExpired = (this.tradeGuidance.action === "EXECUTE_NOW" && rem <= 0) || (this.tradeGuidance.action === "PREPARE" && cnt <= 0);

          if (!isExpired) {
            this.renderTradeGuidanceBanner(ctx, bounds);
          }
        }
      }

      // 5. Render Chart Raiders Cooldown & Lifeline Alert
      if (this.showCooldown) {
        this.renderExecutionAssistance(ctx, bounds);
      }
    }

    /**
     * Render Multi-Timeframe Combo Level Glow Zones
     */
    renderComboLevels(ctx, bounds) {
      const rightAxisMargin = 80;
      const rayWidth = bounds.width - rightAxisMargin;

      this.comboLevels.forEach((combo) => {
        const yTop = this.priceToY(combo.top, bounds);
        const yBottom = this.priceToY(combo.bottom, bounds);
        const zoneHeight = Math.max(4, Math.abs(yBottom - yTop));
        const topY = Math.min(yTop, yBottom);

        ctx.save();
        const grad = ctx.createLinearGradient(0, topY, 0, topY + zoneHeight);
        grad.addColorStop(0, "rgba(168, 85, 247, 0.28)");
        grad.addColorStop(0.5, "rgba(168, 85, 247, 0.40)");
        grad.addColorStop(1, "rgba(168, 85, 247, 0.28)");
        ctx.fillStyle = grad;
        ctx.fillRect(0, topY, rayWidth, zoneHeight);

        // Neon glowing edges
        ctx.strokeStyle = "#C084FC";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(0, topY);
        ctx.lineTo(rayWidth, topY);
        ctx.moveTo(0, topY + zoneHeight);
        ctx.lineTo(rayWidth, topY + zoneHeight);
        ctx.stroke();

        // Combo Zone Badge
        ctx.fillStyle = "rgba(168, 85, 247, 0.90)";
        ctx.font = "bold 10px monospace";
        const tag = `⚡ COMBO LEVEL [${combo.topTimeframe}+${combo.bottomTimeframe}]`;
        const textWidth = ctx.measureText(tag).width;
        ctx.fillRect(rayWidth - textWidth - 16, topY - 14, textWidth + 12, 14);
        ctx.fillStyle = "#FFFFFF";
        ctx.fillText(tag, rayWidth - textWidth - 10, topY - 3);
        ctx.restore();
      });
    }

    /**
     * Render Hold Levels with strict Cotton Candy ray styling
     */
    renderHoldLevels(ctx, bounds) {
      const rightAxisMargin = 85;
      const rayWidth = bounds.width - rightAxisMargin;

      this.holdLevels.forEach((lvl) => {
        if (lvl.status === "HARD_CLOSE_BROKEN") return;

        const yGreedy = this.priceToY(lvl.frontSideGreedy, bounds);
        const yWick = this.priceToY(lvl.frontSideWick, bounds);

        ctx.save();

        const baseColor = lvl.type === "SUPPORT_HOLD" ? "#38BDF8" : "#FB7185";

        if (lvl.status === "UNTESTED") {
          ctx.strokeStyle = baseColor;
          ctx.lineWidth = 2.0;
          ctx.setLineDash([]);
        } else if (lvl.status === "1ST_TEST" || lvl.status === "DEEP_DIVE_HELD") {
          ctx.strokeStyle = baseColor;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([6, 4]); // Dashed line
        } else {
          // BREAK RISK
          ctx.strokeStyle = "#F59E0B"; // Amber warning
          ctx.lineWidth = 1.5;
          ctx.setLineDash([3, 3]);
        }

        // Draw Front-Side Greedy Ray
        ctx.beginPath();
        ctx.moveTo(0, yGreedy);
        ctx.lineTo(rayWidth, yGreedy);
        ctx.stroke();

        // Draw Front-Side Wick Ray (Thinner outer boundary)
        ctx.save();
        ctx.strokeStyle = baseColor;
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 1.0;
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.moveTo(0, yWick);
        ctx.lineTo(rayWidth, yWick);
        ctx.stroke();
        ctx.restore();

        // Ray label on the right
        const stateBadge =
          lvl.status === "UNTESTED"
            ? "UNTESTED (85%)"
            : lvl.status === "DEEP_DIVE_HELD"
            ? "DEEP DIVE"
            : lvl.testsCount >= 2
            ? "BREAK RISK"
            : "1ST TEST";

        const expTag = lvl.targetExpiry ? ` [${lvl.targetExpiry} ${lvl.type === "SUPPORT_HOLD" ? "CALL" : "PUT"}]` : "";
        const label = `${lvl.type === "SUPPORT_HOLD" ? "SUP GREEDY" : "RES GREEDY"} ${lvl.frontSideGreedy.toFixed(4)} [${stateBadge}]${expTag}`;
        ctx.font = "9px monospace";
        ctx.fillStyle = baseColor;
        ctx.fillText(label, rayWidth + 4, yGreedy + 3);

        ctx.restore();
      });
    }

    /**
     * Render Break Levels
     */
    renderBreakLevels(ctx, bounds) {
      const rightAxisMargin = 85;
      const rayWidth = bounds.width - rightAxisMargin;

      this.breakLevels.forEach((brk) => {
        const y = this.priceToY(brk.price, bounds);
        ctx.save();
        ctx.strokeStyle = brk.type === "TOP_BREAK" ? "#EC4899" : "#10B981";
        ctx.lineWidth = 1.2;
        ctx.setLineDash([8, 4]);

        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(rayWidth, y);
        ctx.stroke();

        ctx.fillStyle = brk.type === "TOP_BREAK" ? "#EC4899" : "#10B981";
        ctx.font = "9px monospace";
        ctx.fillText(`BREAK ${brk.price.toFixed(4)}`, rayWidth + 4, y + 3);
        ctx.restore();
      });
    }

    /**
     * Render Current Price Horizontal Line
     */
    renderCurrentPriceLine(ctx, bounds) {
      const y = this.priceToY(this.currentPrice, bounds);
      const rightAxisMargin = 85;

      ctx.save();
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 1.0;
      ctx.setLineDash([4, 2]);

      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(bounds.width - rightAxisMargin, y);
      ctx.stroke();

      // Price tag
      ctx.fillStyle = "#1E293B";
      ctx.fillRect(bounds.width - rightAxisMargin + 2, y - 8, 70, 16);
      ctx.strokeStyle = "#FFFFFF";
      ctx.setLineDash([]);
      ctx.strokeRect(bounds.width - rightAxisMargin + 2, y - 8, 70, 16);

      ctx.fillStyle = "#FFFFFF";
      ctx.font = "bold 10px monospace";
      ctx.fillText(this.currentPrice.toFixed(4), bounds.width - rightAxisMargin + 6, y + 4);
      ctx.restore();
    }

    /**
     * Render Prominent Heikin Ashi Trade Guidance Banner (Advance Alert & Execution Trigger)
     */
    renderTradeGuidanceBanner(ctx, bounds) {
      const tg = this.tradeGuidance;
      if (!tg || !tg.hasSetup) return;
      if (tg.action !== "PREPARE" && tg.action !== "EXECUTE_NOW") return;

      // Continuous 60fps dynamic countdown against real-time 15s candle clock
      const currentEpochSec = Math.floor(Date.now() / 1000);
      const elapsedInBar = currentEpochSec % 15;
      
      let rem = tg.windowRemaining !== undefined ? tg.windowRemaining : 0;
      let cnt = tg.countdown !== undefined ? tg.countdown : 0;

      if (tg.action === "PREPARE") {
        cnt = Math.max(0, 15 - elapsedInBar);
      } else if (tg.action === "EXECUTE_NOW") {
        rem = Math.max(0, 5 - elapsedInBar);
      }

      // Instant Auto-Dismissal: If timer reached 0, banner completely vanishes immediately
      if (tg.action === "EXECUTE_NOW" && rem <= 0) return;
      if (tg.action === "PREPARE" && cnt <= 0) return;

      // Enforce Heikin Ashi Directional Anatomy Filter (R4)
      if (this.candles && this.candles.length >= 2) {
        const TA = global.CottonCandyTAEngine || (typeof CottonCandyTAEngine !== "undefined" ? CottonCandyTAEngine : null);
        if (TA && typeof TA.validateDirectionalAnatomy === "function") {
          const ha = TA.convertToHeikinAshi(this.candles);
          const anatomyCheck = TA.validateDirectionalAnatomy(tg.haSignal || tg, ha);
          if (!anatomyCheck.valid) {
            return; // Conflicting counter-shadows: banner remains hidden
          }
        }
      }

      const cardW = 380;
      const cardH = 58;
      const cardX = Math.max(10, bounds.width - cardW - 95);
      const targetY = tg.levelPrice > 0 ? this.priceToY(tg.levelPrice, bounds) : bounds.height * 0.28;
      const cardY = Math.max(35, Math.min(bounds.height - cardH - 25, targetY - cardH - 12));

      ctx.save();
      const isCall = tg.direction === "CALL";
      const isPrepare = tg.action === "PREPARE";
      const bgGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);

      if (isPrepare) {
        // Amber warning gradient for 5-second advance preparation
        bgGrad.addColorStop(0, "rgba(180, 83, 9, 0.95)");
        bgGrad.addColorStop(1, "rgba(245, 158, 11, 0.95)");
        ctx.strokeStyle = "#FDE68A";
      } else if (isCall) {
        // Vibrant Emerald gradient for immediate long execution
        bgGrad.addColorStop(0, "rgba(6, 78, 59, 0.95)");
        bgGrad.addColorStop(1, "rgba(5, 150, 105, 0.95)");
        ctx.strokeStyle = "#34D399";
      } else {
        // Vibrant Crimson gradient for immediate short execution
        bgGrad.addColorStop(0, "rgba(136, 19, 55, 0.95)");
        bgGrad.addColorStop(1, "rgba(225, 29, 72, 0.95)");
        ctx.strokeStyle = "#FB7185";
      }

      ctx.fillStyle = bgGrad;
      ctx.lineWidth = 2.5;
      this.roundRect(ctx, cardX, cardY, cardW, cardH, 8);
      ctx.fill();
      ctx.stroke();

      // Top Row: Direction + Countdown / Expiry + Probability
      const dirSymbol = isCall ? "▲" : "▼";
      let bannerTitle = "";
      if (isPrepare) {
        bannerTitle = `⏱️ GET READY: ENTER ${tg.direction} IN ${cnt}s`;
      } else {
        bannerTitle = `⚡ CLICK ${tg.direction} NOW! (5s EXPIRY) • ${rem}s`;
      }

      ctx.fillStyle = "#FFFFFF";
      ctx.font = "bold 13px monospace";
      ctx.fillText(bannerTitle, cardX + 12, cardY + 22);

      // Probability Badge
      const probText = `P: ${Math.round((tg.probability || 0.92) * 100)}%`;
      ctx.fillStyle = isPrepare ? "#FEF08A" : "#FFFFFF";
      ctx.font = "bold 11px monospace";
      ctx.fillText(probText, cardX + cardW - 65, cardY + 22);

      // Bottom Row: Guidance text / Timing window
      ctx.fillStyle = isPrepare ? "#FEF3C7" : "#E2E8F0";
      ctx.font = "10px monospace";
      const windowStr = tg.targetTiming ? (tg.targetTiming === "FIRST_5S_OPEN" ? "Candle Open (00:00-00:05)" : "Candle Close (00:10-00:15)") : (tg.timingZone === 1 ? "Candle Open (00:00-00:05)" : "Candle Close (00:10-00:15)");
      const macroStr = tg.macroTrend ? `[Macro: ${tg.macroTrend}]` : "[Trader Edge]";
      const desc = `${macroStr} • ${windowStr}`;
      ctx.fillText(desc, cardX + 12, cardY + 44);

      ctx.restore();
    }

    /**
     * Render Floating CALL / PUT Signal Badges (Fallback)
     */
    renderSignalBadges(ctx, bounds) {
      if (this.activeSignals.length === 0) return;

      const latest = this.activeSignals[this.activeSignals.length - 1];
      const y = this.priceToY(latest.targetPrice, bounds);
      const badgeX = bounds.width * 0.65;
      const badgeY = Math.max(30, Math.min(bounds.height - 40, y - 24));

      ctx.save();
      const isCall = latest.type === "CALL";
      const bgGrad = ctx.createLinearGradient(badgeX, badgeY, badgeX + 220, badgeY + 28);

      if (isCall) {
        bgGrad.addColorStop(0, "rgba(5, 150, 105, 0.95)");
        bgGrad.addColorStop(1, "rgba(16, 185, 129, 0.95)");
        ctx.strokeStyle = "#34D399";
      } else {
        bgGrad.addColorStop(0, "rgba(225, 29, 72, 0.95)");
        bgGrad.addColorStop(1, "rgba(244, 63, 94, 0.95)");
        ctx.strokeStyle = "#FB7185";
      }

      ctx.fillStyle = bgGrad;
      ctx.lineWidth = 2.0;
      this.roundRect(ctx, badgeX, badgeY, 230, 32, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#FFFFFF";
      ctx.font = "bold 12px monospace";
      ctx.fillText(latest.badgeText, badgeX + 12, badgeY + 20);

      ctx.restore();
    }

    /**
     * Render Chart Raiders 3-Second Cooldown & Lifeline Alert
     */
    renderExecutionAssistance(ctx, bounds) {
      if (!this.executionEvent) return;

      const ev = this.executionEvent;
      const y = this.priceToY(ev.levelPrice, bounds);
      const centerX = bounds.width * 0.45;
      const centerY = Math.max(40, y - 30);

      // 1. Lifeline Alert (Auto-dismiss after 4.5s)
      if (ev.lifelineReversalAlert) {
        const triggerTime = ev.lifelineTriggerTime || ev.timestamp || Date.now();
        if (Date.now() - triggerTime > 4500) {
          return; // Expired, do not render
        }
        ctx.save();
        const bannerW = 280;
        const bannerH = 34;
        const bx = centerX - bannerW / 2;
        const by = centerY - bannerH / 2;

        ctx.fillStyle = "rgba(239, 68, 68, 0.95)";
        ctx.strokeStyle = "#FEF08A";
        ctx.lineWidth = 2.5;
        this.roundRect(ctx, bx, by, bannerW, bannerH, 6);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#FFFFFF";
        ctx.font = "bold 12px monospace";
        const dirText = ev.lifelineDirection || "REVERSE";
        ctx.fillText(`⚡ LIFELINE: REVERSE TO ${dirText}!`, bx + 14, by + 21);
        ctx.restore();
        return;
      }

      // 2. Active 3-Second Trade Delay Timer Ring
      if (ev.isCooldownActive && ev.cooldownRemainingSeconds > 0) {
        ctx.save();
        const radius = 16;
        const remaining = ev.cooldownRemainingSeconds;
        const progress = remaining / 3.0;

        ctx.beginPath();
        ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
        ctx.fill();
        ctx.lineWidth = 3.0;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.2)";
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(
          centerX,
          centerY,
          radius,
          -Math.PI / 2,
          -Math.PI / 2 + Math.PI * 2 * progress,
          false
        );
        ctx.strokeStyle = "#F59E0B";
        ctx.lineWidth = 3.5;
        ctx.stroke();

        ctx.fillStyle = "#FFFFFF";
        ctx.font = "bold 10px monospace";
        ctx.fillText(`${remaining.toFixed(1)}s`, centerX - 10, centerY + 3);

        ctx.font = "bold 9px monospace";
        ctx.fillStyle = "#F59E0B";
        ctx.fillText("TRADE DELAY", centerX + radius + 8, centerY + 3);

        ctx.restore();
      }
    }

    roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    }

    destroy() {
      if (this.animFrameId) cancelAnimationFrame(this.animFrameId);
      if (this.resizeObserver) this.resizeObserver.disconnect();
      if (this.overlayCanvas && this.overlayCanvas.parentElement) {
        this.overlayCanvas.parentElement.removeChild(this.overlayCanvas);
      }
      this.overlayCanvas = null;
      this.ctx = null;
    }
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { OverlayRenderer };
  } else {
    global.OverlayRenderer = OverlayRenderer;
  }
})(typeof window !== "undefined" ? window : globalThis);
