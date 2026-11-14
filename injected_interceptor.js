/**
 * injected_interceptor.js - MAIN World WebSocket Interceptor for Pocket Option
 * 
 * Injected into the page context (MAIN World) before broker scripts execute.
 * Intercepts incoming WebSocket streams across standard and proprietary OTC assets.
 * Extracts live ticks, asset switches, and candle history, forwarding to content.js.
 */

(function () {
  if (window.__PO_HUD_INTERCEPTOR_ACTIVE__) return;
  window.__PO_HUD_INTERCEPTOR_ACTIVE__ = true;

  const OriginalWebSocket = window.WebSocket;
  const stats = {
    connectedSockets: 0,
    ticksIntercepted: 0,
    historyPackets: 0,
    activeAsset: "EURUSD_otc",
    lastTick: null,
  };

  window.__PO_HUD_INTERCEPTOR__ = {
    stats,
    setActiveAsset: (asset) => {
      if (asset) stats.activeAsset = asset;
    },
    sendSimulatedTick: (tick) => dispatchTick(tick),
  };

  // Allow content script to lock active asset directly from broker DOM
  window.addEventListener("po_hud_set_asset", (e) => {
    if (e.detail && e.detail.asset) {
      stats.activeAsset = e.detail.asset;
    }
  });

  function notifyExtension(type, data) {
    // 1. Dispatch custom DOM event
    try {
      window.dispatchEvent(
        new CustomEvent("po_hud_packet", {
          detail: { type, data },
        })
      );
    } catch (e) {}

    // 2. Also dispatch window.postMessage for cross-context redundancy
    try {
      window.postMessage(
        {
          source: "PO_HUD_INTERCEPTOR",
          type,
          data,
        },
        "*"
      );
    } catch (e) {}
  }

  function dispatchTick(tick) {
    if (!tick || isNaN(tick.price)) return;
    stats.ticksIntercepted++;
    // CRITICAL: Do NOT overwrite stats.activeAsset with random background multiplexed asset!
    // Pocket Option streams quotes for 40+ watchlist symbols simultaneously.
    if (!tick.asset) {
      tick.asset = stats.activeAsset;
    }
    stats.lastTick = tick;
    window.__PO_HUD_LAST_TICK__ = tick;
    notifyExtension("TICK", tick);
  }

  function dispatchHistory(data) {
    stats.historyPackets++;
    notifyExtension("HISTORY", data);
  }

  function dispatchAssetChange(asset) {
    if (!asset) return;
    stats.activeAsset = asset;
    notifyExtension("ASSET_CHANGE", { asset });
  }

  /**
   * Helper to decode text from ArrayBuffer or TypedArray
   */
  function decodeBuffer(buffer) {
    try {
      return new TextDecoder("utf-8").decode(buffer);
    } catch (e) {
      return null;
    }
  }

  /**
   * Parse Socket.IO or raw WebSocket message
   */
  function parseMessageData(raw) {
    if (!raw) return;

    if (typeof raw === "string") {
      parseMessageText(raw);
    } else if (raw instanceof ArrayBuffer) {
      const text = decodeBuffer(raw);
      if (text) parseMessageText(text);
    } else if (ArrayBuffer.isView(raw)) {
      const text = decodeBuffer(raw.buffer);
      if (text) parseMessageText(text);
    } else if (typeof Blob !== "undefined" && raw instanceof Blob) {
      if (typeof raw.text === "function") {
        raw.text().then((text) => {
          if (text) parseMessageText(text);
        }).catch(() => {});
      } else {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === "string") parseMessageText(reader.result);
        };
        reader.readAsText(raw);
      }
    }
  }

  function parseMessageText(text) {
    if (!text || typeof text !== "string") return;

    let jsonPayload = null;
    // Find the first opening bracket [ or brace {
    const bracketIdx = text.search(/[{}\[]/);
    if (bracketIdx !== -1) {
      try {
        jsonPayload = JSON.parse(text.slice(bracketIdx));
      } catch (e) {}
    } else {
      try {
        jsonPayload = JSON.parse(text);
      } catch (e) {}
    }

    if (!jsonPayload) return;

    // Format A: Socket.IO event array -> ["updateStream", [ ... ]]
    if (Array.isArray(jsonPayload) && jsonPayload.length >= 2 && typeof jsonPayload[0] === "string") {
      const eventName = jsonPayload[0];
      const payload = jsonPayload[1];

      // 1. Live stream updates (ticks)
      if (eventName === "updateStream" || eventName === "updateQuotes" || eventName === "tick") {
        extractTicksFromPayload(payload);
        return;
      }

      // 2. Candle History
      if (
        eventName === "loadHistoryPeriod" ||
        eventName === "history" ||
        eventName === "historyCandles" ||
        eventName === "loadHistory"
      ) {
        dispatchHistory({
          asset: stats.activeAsset,
          candles: payload,
        });
        return;
      }

      // 3. User balance or trade events
      if (eventName === "changeSymbol" || eventName === "changeActive") {
        if (typeof payload === "string") {
          dispatchAssetChange(payload);
        } else if (payload && payload.asset) {
          dispatchAssetChange(payload.asset);
        }
        return;
      }
    }

    // Format B: Direct tick payload or object array
    extractTicksFromPayload(jsonPayload);
  }

  /**
   * Flexible parser for varied Pocket Option tick schemas:
   * - [ [asset, timestamp, price], ... ]
   * - [ { "0": asset, "1": timestamp, "2": price }, ... ]
   * - [ { active: "EURUSD_otc", time: 171..., price: 1.0823 }, ... ]
   * - { symbol: "EURUSD_otc", price: 1.0823, time: 171... }
   */
  function extractTicksFromPayload(payload) {
    if (!payload) return;

    if (Array.isArray(payload)) {
      payload.forEach((item) => {
        if (Array.isArray(item)) {
          // [asset_id, timestamp, price] or [timestamp, price]
          if (item.length >= 3) {
            dispatchTick({
              asset: String(item[0]),
              timestamp: Number(item[1]),
              price: Number(item[2]),
            });
          } else if (item.length === 2) {
            dispatchTick({
              asset: stats.activeAsset,
              timestamp: Number(item[0]),
              price: Number(item[1]),
            });
          }
        } else if (typeof item === "object" && item !== null) {
          const asset = item.active || item.symbol || item.asset || item["0"] || stats.activeAsset;
          const timestamp = item.time || item.timestamp || item["1"] || Date.now() / 1000;
          const price = item.price ?? item.close ?? item.rate ?? item["2"];

          if (price !== undefined) {
            dispatchTick({
              asset: String(asset),
              timestamp: Number(timestamp),
              price: Number(price),
            });
          }
        }
      });
    } else if (typeof payload === "object" && payload !== null) {
      if (payload.price !== undefined || payload.close !== undefined) {
        dispatchTick({
          asset: String(payload.active || payload.symbol || payload.asset || stats.activeAsset),
          timestamp: Number(payload.time || payload.timestamp || Date.now() / 1000),
          price: Number(payload.price ?? payload.close),
        });
      }
    }
  }

  /**
   * Parse outgoing client messages (e.g. user selected new asset in Pocket Option)
   */
  function parseOutgoingMessage(data) {
    if (typeof data !== "string") return;

    if (data.startsWith("42") || data.startsWith("43")) {
      const firstBracket = data.indexOf("[");
      if (firstBracket !== -1) {
        try {
          const parsed = JSON.parse(data.slice(firstBracket));
          if (Array.isArray(parsed) && parsed.length >= 2) {
            const eventName = parsed[0];
            const payload = parsed[1];
            if (eventName === "changeSymbol" || eventName === "changeActive") {
              const asset = typeof payload === "string" ? payload : payload?.asset || payload?.active;
              if (asset) dispatchAssetChange(asset);
            }
          }
        } catch (e) {}
      }
    }
  }

  /**
   * Hook window.WebSocket constructor
   */
  function HookedWebSocket(url, protocols) {
    const ws = protocols ? new OriginalWebSocket(url, protocols) : new OriginalWebSocket(url);
    stats.connectedSockets++;

    // Hook send method
    const origSend = ws.send.bind(ws);
    ws.send = function (data) {
      try {
        parseOutgoingMessage(data);
      } catch (err) {}
      return origSend(data);
    };

    // Hook message listener
    ws.addEventListener("message", function (event) {
      try {
        parseMessageData(event.data);
      } catch (err) {}
    });

    // Handle onmessage setter
    let customOnMessage = null;
    Object.defineProperty(ws, "onmessage", {
      get() {
        return customOnMessage;
      },
      set(fn) {
        customOnMessage = fn;
        ws.addEventListener("message", function (ev) {
          if (typeof customOnMessage === "function") {
            customOnMessage.call(ws, ev);
          }
        });
      },
    });

    return ws;
  }

  HookedWebSocket.prototype = OriginalWebSocket.prototype;
  HookedWebSocket.CONNECTING = OriginalWebSocket.CONNECTING;
  HookedWebSocket.OPEN = OriginalWebSocket.OPEN;
  HookedWebSocket.CLOSING = OriginalWebSocket.CLOSING;
  HookedWebSocket.CLOSED = OriginalWebSocket.CLOSED;

  window.WebSocket = HookedWebSocket;
  console.log("[PO Cotton Candy HUD] WebSocket Interceptor active in MAIN world.");
})();
