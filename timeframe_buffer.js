/**
 * timeframe_buffer.js - In-Memory Multi-Timeframe Candle Buffer
 * 
 * Constructs real-time OHLCV bars across selectable intervals:
 * 5s, 15s, 30s, 1m, and 5m.
 * Maintains a rolling buffer of at least 200 completed candles per timeframe.
 */

(function (global) {
  const INTERVAL_SECONDS = {
    "5s": 5,
    "15s": 15,
    "30s": 30,
    "1m": 60,
    "5m": 300,
  };

  class TimeframeBuffer {
    constructor(maxCandlesPerTimeframe = 300) {
      this.maxCandles = Math.max(200, maxCandlesPerTimeframe);
      this.activeAsset = "EURUSD_otc";
      this.buffers = {};
      this.resetAll();
    }

    /**
     * Clear and reset all buffers
     */
    resetAll(asset = "EURUSD_otc") {
      this.activeAsset = asset;
      this.buffers = {};
      Object.keys(INTERVAL_SECONDS).forEach((tf) => {
        this.buffers[tf] = {
          interval: INTERVAL_SECONDS[tf],
          candles: [],      // Array of finalized candles
          currentBar: null,  // In-progress forming candle
        };
      });
    }

    /**
     * Ingest a single real-time tick
     * @param {Object} tick { price, timestamp, volume, asset }
     * @returns {boolean} True if any candle was finalized on this tick
     */
    addTick(tick) {
      if (!tick || typeof tick.price !== "number" || isNaN(tick.price)) return false;

      const price = Number(tick.price);
      // Ensure timestamp in seconds
      let timestamp = Number(tick.timestamp || Date.now() / 1000);
      if (timestamp > 1e11) timestamp = Math.floor(timestamp / 1000); // convert ms to s
      const volume = Number(tick.volume || 1);

      if (tick.asset && tick.asset !== this.activeAsset) {
        this.resetAll(tick.asset);
      }

      let anyFinalized = false;

      Object.keys(INTERVAL_SECONDS).forEach((tf) => {
        const intervalSec = INTERVAL_SECONDS[tf];
        const bucketTime = Math.floor(timestamp / intervalSec) * intervalSec;
        const buf = this.buffers[tf];

        if (!buf.currentBar) {
          buf.currentBar = {
            time: bucketTime,
            open: price,
            high: price,
            low: price,
            close: price,
            volume: volume,
          };
        } else if (bucketTime > buf.currentBar.time) {
          // Finalize previous candle
          const finalized = this._createCandleObject(buf.currentBar);
          buf.candles.push(finalized);
          if (buf.candles.length > this.maxCandles) {
            buf.candles.shift();
          }
          anyFinalized = true;

          // Start new bar
          buf.currentBar = {
            time: bucketTime,
            open: price,
            high: price,
            low: price,
            close: price,
            volume: volume,
          };
        } else {
          // Update in-progress candle
          buf.currentBar.high = Math.max(buf.currentBar.high, price);
          buf.currentBar.low = Math.min(buf.currentBar.low, price);
          buf.currentBar.close = price;
          buf.currentBar.volume += volume;
        }
      });

      return anyFinalized;
    }

    /**
     * Ingest historical candles directly from Pocket Option packets
     * Formats supported:
     * - [{ time, open, high, low, close, volume }]
     * - [[time, open, close, high, low], ...]
     * - [[time, price], ...]
     */
    loadHistory(rawCandles, timeframe = "1m") {
      if (!Array.isArray(rawCandles) || rawCandles.length === 0) return;

      const normalized = [];
      rawCandles.forEach((item) => {
        if (!item) return;
        let c = null;
        if (Array.isArray(item)) {
          if (item.length >= 5) {
            // [time, open, close, high, low] or [time, open, high, low, close]
            let t = Number(item[0]);
            if (t > 1e11) t = Math.floor(t / 1000);
            const o = Number(item[1]);
            const c_val = Number(item[2]);
            const h = Number(item[3]);
            const l = Number(item[4]);
            c = { time: t, open: o, high: Math.max(h, o, c_val), low: Math.min(l, o, c_val), close: c_val, volume: 1 };
          } else if (item.length >= 2) {
            let t = Number(item[0]);
            if (t > 1e11) t = Math.floor(t / 1000);
            const p = Number(item[1]);
            c = { time: t, open: p, high: p, low: p, close: p, volume: 1 };
          }
        } else if (typeof item === "object") {
          let t = Number(item.time || item.timestamp);
          if (t > 1e11) t = Math.floor(t / 1000);
          const o = Number(item.open ?? item.price);
          const h = Number(item.high ?? item.price);
          const l = Number(item.low ?? item.price);
          const cl = Number(item.close ?? item.price);
          c = { time: t, open: o, high: h, low: l, close: cl, volume: Number(item.volume || 1) };
        }

        if (c && !isNaN(c.open) && !isNaN(c.close)) {
          normalized.push(c);
        }
      });

      // Sort ascending by time
      normalized.sort((a, b) => a.time - b.time);

      // Populate base buffer
      if (this.buffers[timeframe]) {
        this.buffers[timeframe].candles = normalized
          .slice(-this.maxCandles)
          .map((c) => this._createCandleObject(c));
      }

      // Re-aggregate into other timeframes if needed
      this._rebuildTimeframesFromHistory(normalized);
    }

    /**
     * Resample ticks / 1m candles into 5s, 15s, 30s, 5m buffers
     */
    _rebuildTimeframesFromHistory(candles) {
      Object.keys(INTERVAL_SECONDS).forEach((tf) => {
        const intervalSec = INTERVAL_SECONDS[tf];
        const aggregated = [];
        let currentBucket = null;

        candles.forEach((c) => {
          const bucketTime = Math.floor(c.time / intervalSec) * intervalSec;
          if (!currentBucket || bucketTime !== currentBucket.time) {
            if (currentBucket) {
              aggregated.push(this._createCandleObject(currentBucket));
            }
            currentBucket = {
              time: bucketTime,
              open: c.open,
              high: c.high,
              low: c.low,
              close: c.close,
              volume: c.volume,
            };
          } else {
            currentBucket.high = Math.max(currentBucket.high, c.high);
            currentBucket.low = Math.min(currentBucket.low, c.low);
            currentBucket.close = c.close;
            currentBucket.volume += c.volume;
          }
        });

        if (currentBucket) {
          aggregated.push(this._createCandleObject(currentBucket));
        }

        this.buffers[tf].candles = aggregated.slice(-this.maxCandles);
      });
    }

    _createCandleObject(raw) {
      if (global.CottonCandyTAEngine) {
        return global.CottonCandyTAEngine.createCandle(
          raw.time,
          raw.open,
          raw.high,
          raw.low,
          raw.close,
          raw.volume
        );
      }
      const open = Number(raw.open);
      const high = Number(raw.high);
      const low = Number(raw.low);
      const close = Number(raw.close);
      return {
        time: Number(raw.time),
        open,
        high,
        low,
        close,
        volume: Number(raw.volume || 1),
        bodyTop: Math.max(open, close),
        bodyBottom: Math.min(open, close),
        bodyHeight: Math.abs(close - open),
        upperWick: high - Math.max(open, close),
        lowerWick: Math.min(open, close) - low,
        isAccumulation: close >= open,
        isDistribution: close < open,
      };
    }

    /**
     * Get all completed candles for a timeframe plus the live forming candle
     */
    getCandles(timeframe = "1m") {
      const buf = this.buffers[timeframe] || this.buffers["1m"];
      const list = buf.candles.slice();
      if (buf.currentBar) {
        list.push(this._createCandleObject(buf.currentBar));
      }
      return list;
    }

    /**
     * Get only completed candles
     */
    getCompletedCandles(timeframe = "1m") {
      const buf = this.buffers[timeframe] || this.buffers["1m"];
      return buf.candles;
    }

    /**
     * Get currently active in-progress candle
     */
    getCurrentCandle(timeframe = "1m") {
      const buf = this.buffers[timeframe] || this.buffers["1m"];
      if (buf.currentBar) {
        return this._createCandleObject(buf.currentBar);
      }
      return buf.candles.length > 0 ? buf.candles[buf.candles.length - 1] : null;
    }

    /**
     * Buffer size check
     */
    getCount(timeframe = "1m") {
      const buf = this.buffers[timeframe];
      return buf ? buf.candles.length : 0;
    }
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { TimeframeBuffer, INTERVAL_SECONDS };
  } else {
    global.TimeframeBuffer = TimeframeBuffer;
    global.INTERVAL_SECONDS = INTERVAL_SECONDS;
  }
})(typeof window !== "undefined" ? window : globalThis);
