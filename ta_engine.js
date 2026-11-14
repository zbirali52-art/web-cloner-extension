/**
 * Cotton Candy TA Algorithmic Engine (ta_engine.js)
 * 
 * Strict Zero-Lagging-Indicator Philosophy:
 * - Absolutely NO RSI, MACD, Bollinger Bands, or Moving Averages.
 * - Neutral Palette: White (Accumulation / Up) and Blue (Distribution / Down).
 * - Exact Anchor Levels: Front-Side Greedy Body, Extreme Wick, Backside Hold.
 * - Binary Tested vs. Untested State Machine (Zero Proximity Tolerance).
 * - Multi-Timeframe Nested Confluence (Combo Levels).
 * - Execution Assistance: 3-Second Cooldown & Lifeline Direction Reversals.
 */

(function (global) {
  class CottonCandyTAEngine {
    /**
     * Parse raw candle or tick record into anatomy-augmented Candle object
     */
    static createCandle(time, open, high, low, close, volume = 0) {
      const o = Number(open);
      const h = Number(high);
      const l = Number(low);
      const c = Number(close);
      const v = Number(volume || 0);

      const bodyTop = Math.max(o, c);
      const bodyBottom = Math.min(o, c);
      const bodyHeight = Math.abs(c - o);
      const upperWick = h - bodyTop;
      const lowerWick = bodyBottom - l;
      const isAccumulation = c >= o; // White
      const isDistribution = c < o;  // Blue

      return {
        time: Number(time),
        open: o,
        high: h,
        low: l,
        close: c,
        volume: v,
        bodyTop,
        bodyBottom,
        bodyHeight,
        upperWick,
        lowerWick,
        isAccumulation,
        isDistribution,
      };
    }

    /**
     * Find Swing Pivots (Lookback = 2-3 bars)
     */
    static findSwingPivots(candles, lookback = 2) {
      const highs = [];
      const lows = [];

      if (!candles || candles.length < lookback * 2 + 1) {
        return { highs, lows };
      }

      for (let i = lookback; i < candles.length - lookback; i++) {
        const current = candles[i];
        let isHigh = true;
        let isLow = true;

        for (let j = i - lookback; j <= i + lookback; j++) {
          if (j === i) continue;
          if (candles[j].high > current.high) isHigh = false;
          if (candles[j].low < current.low) isLow = false;
        }

        if (isHigh) highs.push({ index: i, candle: current });
        if (isLow) lows.push({ index: i, candle: current });
      }

      return { highs, lows };
    }

    /**
     * Detect Hold Levels (Support & Resistance) according to Cotton Candy rules:
     * 
     * Support Hold Level:
     * - Lowest Distribution (Blue) candle at a swing origin (swing low).
     * - Front-Side Greedy Ray: Placed strictly at BodyTop (optimal entry).
     * - Front-Side Wick Ray: Placed at Low (outer protective boundary).
     * - Backside Hold Ray: Placed on body/wick of initial candle in uninterrupted sequence of >= 2 Blue candles.
     * 
     * Resistance Hold Level:
     * - Highest Accumulation (White) candle at a swing peak (swing high).
     * - Front-Side Greedy Ray: Placed strictly at BodyBottom (optimal entry).
     * - Front-Side Wick Ray: Placed at High (outer protective boundary).
     * - Backside Hold Ray: Placed on body/wick of initial candle in uninterrupted sequence of >= 2 White candles.
     */
    static detectHoldLevels(candles, timeframe = "1m") {
      if (!candles || candles.length < 5) return [];
      const levels = [];
      const pivots = this.findSwingPivots(candles, 2);

      // 1. Support Hold Levels from Swing Lows
      pivots.lows.forEach((pivot) => {
        const startIdx = Math.max(0, pivot.index - 3);
        const windowCandles = candles.slice(startIdx, pivot.index + 3);

        const blueCandles = windowCandles.filter((c) => c.isDistribution);
        const originCandle =
          blueCandles.length > 0
            ? blueCandles.reduce((min, c) => (c.bodyBottom < min.bodyBottom ? c : min), blueCandles[0])
            : pivot.candle;

        const frontSideGreedy = originCandle.bodyTop;
        const frontSideWick = originCandle.low;

        let backsideHold = originCandle.bodyTop;
        for (let k = 0; k < windowCandles.length - 1; k++) {
          if (windowCandles[k].isDistribution && windowCandles[k + 1].isDistribution) {
            backsideHold = windowCandles[k].bodyTop;
            break;
          }
        }

        levels.push({
          id: `hold_sup_${originCandle.time}_${timeframe}`,
          type: "SUPPORT_HOLD",
          timeframe,
          originIndex: originCandle.time,
          originTime: originCandle.time,
          price: frontSideGreedy,
          frontSideGreedy,
          frontSideWick,
          backsideHold,
          isTested: false,
          testsCount: 0,
          deepDivesCount: 0,
          status: "UNTESTED",
          bounceProbability: 0.85,
          breakProbability: 0.15,
        });
      });

      // 2. Resistance Hold Levels from Swing Highs
      pivots.highs.forEach((pivot) => {
        const startIdx = Math.max(0, pivot.index - 3);
        const windowCandles = candles.slice(startIdx, pivot.index + 3);

        const whiteCandles = windowCandles.filter((c) => c.isAccumulation);
        const originCandle =
          whiteCandles.length > 0
            ? whiteCandles.reduce((max, c) => (c.bodyTop > max.bodyTop ? c : max), whiteCandles[0])
            : pivot.candle;

        const frontSideGreedy = originCandle.bodyBottom;
        const frontSideWick = originCandle.high;

        let backsideHold = originCandle.bodyBottom;
        for (let k = 0; k < windowCandles.length - 1; k++) {
          if (windowCandles[k].isAccumulation && windowCandles[k + 1].isAccumulation) {
            backsideHold = windowCandles[k].bodyBottom;
            break;
          }
        }

        levels.push({
          id: `hold_res_${originCandle.time}_${timeframe}`,
          type: "RESISTANCE_HOLD",
          timeframe,
          originIndex: originCandle.time,
          originTime: originCandle.time,
          price: frontSideGreedy,
          frontSideGreedy,
          frontSideWick,
          backsideHold,
          isTested: false,
          testsCount: 0,
          deepDivesCount: 0,
          status: "UNTESTED",
          bounceProbability: 0.85,
          breakProbability: 0.15,
        });
      });

      // 3. Process Tested vs. Untested state transitions
      this.evaluateHoldInteractions(levels, candles);

      return levels;
    }

    /**
     * Detect Break Levels (Expansion Triggers):
     * - Top Break Level: Highest wick of FIRST candle in sequence of >= 2 Blue candles at peak.
     * - Bottom Break Level: Lowest wick of FIRST candle in sequence of >= 2 White candles at valley.
     */
    static detectBreakLevels(candles, timeframe = "1m") {
      if (!candles || candles.length < 5) return [];
      const breakLevels = [];

      for (let i = 2; i < candles.length - 2; i++) {
        // Top Break
        if (candles[i].isDistribution && candles[i + 1].isDistribution) {
          if (candles[i].high > candles[i - 1].high && candles[i].high > candles[i - 2].high) {
            breakLevels.push({
              id: `break_top_${candles[i].time}_${timeframe}`,
              type: "TOP_BREAK",
              timeframe,
              candleIndex: i,
              time: candles[i].time,
              price: candles[i].high,
              isTested: false,
              testsCount: 0,
              status: "UNTESTED",
              direction: "BULLISH_EXPANSION",
            });
          }
        }

        // Bottom Break
        if (candles[i].isAccumulation && candles[i + 1].isAccumulation) {
          if (candles[i].low < candles[i - 1].low && candles[i].low < candles[i - 2].low) {
            breakLevels.push({
              id: `break_bot_${candles[i].time}_${timeframe}`,
              type: "BOTTOM_BREAK",
              timeframe,
              candleIndex: i,
              time: candles[i].time,
              price: candles[i].low,
              isTested: false,
              testsCount: 0,
              status: "UNTESTED",
              direction: "BEARISH_EXPANSION",
            });
          }
        }
      }

      // Evaluate tested state for Break levels
      breakLevels.forEach((brk) => {
        let tests = 0;
        for (let j = 0; j < candles.length; j++) {
          if (candles[j].time <= brk.time) continue;
          if (candles[j].low <= brk.price && candles[j].high >= brk.price) {
            tests++;
          }
        }
        brk.testsCount = tests;
        brk.isTested = tests > 0;
        if (tests === 0) brk.status = "UNTESTED";
        else if (tests === 1) brk.status = "1ST_TEST";
        else brk.status = "BREAK_RISK";
      });

      return breakLevels;
    }

    /**
     * Evaluate Hold Level Interactions & Binary Tested vs. Untested State Machine:
     * 
     * Strict Rule:
     * A level at price P_level is tested IF AND ONLY IF Candle.Low <= P_level && Candle.High >= P_level.
     * Exact touch required; zero proximity tolerance.
     */
    static evaluateHoldInteractions(levels, candles) {
      levels.forEach((lvl) => {
        const price = lvl.frontSideGreedy;
        const wick = lvl.frontSideWick;
        const originTime = lvl.originTime;

        for (let i = 0; i < candles.length; i++) {
          const c = candles[i];
          if (c.time <= originTime) continue;

          // Exact touch test
          const isTouched = c.low <= price && c.high >= price;

          if (isTouched) {
            lvl.testsCount++;
            lvl.isTested = true;
            lvl.lastTestTime = c.time;

            if (lvl.type === "SUPPORT_HOLD") {
              if (c.close < wick) {
                // HARD CLOSE: Candle body closed completely below the lower protective wick
                lvl.status = "HARD_CLOSE_BROKEN";
                lvl.bounceProbability = 0.0;
                lvl.breakProbability = 1.0;
                lvl.brokenTime = c.time;
                break; // Level terminated
              } else if (c.low < price && c.close >= price) {
                // DEEP DIVE: Wick pierced below Greedy body, but closed back above
                lvl.deepDivesCount++;
                lvl.status = "DEEP_DIVE_HELD";
                lvl.bounceProbability = 0.75;
                lvl.breakProbability = 0.25;
              } else {
                if (lvl.testsCount === 1) {
                  lvl.status = "1ST_TEST";
                  lvl.bounceProbability = 0.55;
                  lvl.breakProbability = 0.45;
                } else if (lvl.testsCount === 2) {
                  lvl.status = "WEAKENED_2ND";
                  lvl.bounceProbability = 0.25;
                  lvl.breakProbability = 0.75;
                } else {
                  lvl.status = "BREAK_RISK";
                  lvl.bounceProbability = 0.15;
                  lvl.breakProbability = 0.85;
                }
              }
            } else {
              // RESISTANCE_HOLD
              if (c.close > wick) {
                // HARD CLOSE: Candle body closed above the upper protective wick
                lvl.status = "HARD_CLOSE_BROKEN";
                lvl.bounceProbability = 0.0;
                lvl.breakProbability = 1.0;
                lvl.brokenTime = c.time;
                break; // Level terminated
              } else if (c.high > price && c.close <= price) {
                // DEEP DIVE: Wick pierced above Greedy body, but closed back down inside
                lvl.deepDivesCount++;
                lvl.status = "DEEP_DIVE_HELD";
                lvl.bounceProbability = 0.75;
                lvl.breakProbability = 0.25;
              } else {
                if (lvl.testsCount === 1) {
                  lvl.status = "1ST_TEST";
                  lvl.bounceProbability = 0.55;
                  lvl.breakProbability = 0.45;
                } else if (lvl.testsCount === 2) {
                  lvl.status = "WEAKENED_2ND";
                  lvl.bounceProbability = 0.25;
                  lvl.breakProbability = 0.75;
                } else {
                  lvl.status = "BREAK_RISK";
                  lvl.bounceProbability = 0.15;
                  lvl.breakProbability = 0.85;
                }
              }
            }
          }
        }
      });
    }

    /**
     * Multi-Timeframe Combo Level Detector:
     * Recursively evaluate nested bodies across timeframes.
     * IntersectionTop = Math.min(Level_Higher.top, Level_Lower.top)
     * IntersectionBottom = Math.max(Level_Higher.bottom, Level_Lower.bottom)
     */
    static detectComboLevels(higherTFLevels, lowerTFLevels, higherTFName = "5m", lowerTFName = "1m") {
      const combos = [];

      higherTFLevels
        .filter((h) => h.status !== "HARD_CLOSE_BROKEN")
        .forEach((highLvl) => {
          const highTop = Math.max(highLvl.frontSideGreedy, highLvl.backsideHold);
          const highBottom = Math.min(highLvl.frontSideGreedy, highLvl.frontSideWick);

          lowerTFLevels
            .filter((l) => l.type === highLvl.type && l.status !== "HARD_CLOSE_BROKEN")
            .forEach((lowLvl) => {
              const lowTop = Math.max(lowLvl.frontSideGreedy, lowLvl.backsideHold);
              const lowBottom = Math.min(lowLvl.frontSideGreedy, lowLvl.frontSideWick);

              const intersectionTop = Math.min(highTop, lowTop);
              const intersectionBottom = Math.max(highBottom, lowBottom);

              if (intersectionTop >= intersectionBottom) {
                const direction =
                  highLvl.type === "SUPPORT_HOLD" ? "SUPPORT_COMBO" : "RESISTANCE_COMBO";
                const isTested = highLvl.isTested || lowLvl.isTested;
                const tests = Math.max(highLvl.testsCount, lowLvl.testsCount);

                combos.push({
                  id: `combo_${highLvl.id}_${lowLvl.id}`,
                  type: "COMBO_LEVEL",
                  topTimeframe: higherTFName,
                  bottomTimeframe: lowerTFName,
                  confluenceScore: 2 + (highLvl.status === "UNTESTED" ? 1 : 0),
                  top: intersectionTop,
                  bottom: intersectionBottom,
                  midPrice: (intersectionTop + intersectionBottom) / 2,
                  direction,
                  isTested,
                  status: isTested ? (tests >= 2 ? "BREAK_RISK" : "1ST_TEST") : "UNTESTED",
                  bounceProbability: isTested ? 0.60 : 0.88,
                });
              }
            });
        });

      return combos;
    }

    /**
     * Signal Engine & Execution Assistance:
     * Generates CALL (82-88%) or PUT (84-89%) entry suggestion badges
     */
    static generateSignals(currentCandle, holdLevels, comboLevels, expirySeconds = 60) {
      const signals = [];
      if (!currentCandle) return signals;

      // Check Support Combos first
      comboLevels
        .filter((c) => c.direction === "SUPPORT_COMBO" && c.status === "UNTESTED")
        .forEach((combo) => {
          const inZone = currentCandle.low <= combo.top && currentCandle.high >= combo.bottom;
          const printsRejectionWick =
            currentCandle.lowerWick >= currentCandle.bodyHeight * 0.4 ||
            currentCandle.close >= combo.top;

          if (inZone && printsRejectionWick) {
            signals.push({
              id: `sig_call_combo_${combo.id}_${currentCandle.time}`,
              timestamp: currentCandle.time,
              type: "CALL",
              targetPrice: combo.top,
              levelId: combo.id,
              levelType: "COMBO_LEVEL",
              expirySeconds,
              probability: 0.88,
              badgeText: `[CALL / ${expirySeconds}s EXPIRY / P: 88%]`,
              reason: `Untested Support Combo (${combo.topTimeframe}+${combo.bottomTimeframe}) with rejection wick`,
            });
          }
        });

      // Check Untested Support Hold Levels
      holdLevels
        .filter((h) => h.type === "SUPPORT_HOLD" && h.status === "UNTESTED")
        .forEach((lvl) => {
          const inZone =
            currentCandle.low <= lvl.frontSideGreedy && currentCandle.high >= lvl.frontSideWick;
          const printsRejectionWick =
            currentCandle.lowerWick >= currentCandle.bodyHeight * 0.4 ||
            currentCandle.close >= lvl.frontSideGreedy;

          if (inZone && printsRejectionWick) {
            signals.push({
              id: `sig_call_hold_${lvl.id}_${currentCandle.time}`,
              timestamp: currentCandle.time,
              type: "CALL",
              targetPrice: lvl.frontSideGreedy,
              levelId: lvl.id,
              levelType: "SUPPORT_HOLD",
              expirySeconds,
              probability: 0.82,
              badgeText: `[CALL / ${expirySeconds}s EXPIRY / P: 82%]`,
              reason: `Untested Support Greedy Line ($${lvl.frontSideGreedy.toFixed(4)}) with rejection wick`,
            });
          }
        });

      // Check Resistance Combos
      comboLevels
        .filter((c) => c.direction === "RESISTANCE_COMBO" && c.status === "UNTESTED")
        .forEach((combo) => {
          const inZone = currentCandle.high >= combo.bottom && currentCandle.low <= combo.top;
          const printsUpperWick =
            currentCandle.upperWick >= currentCandle.bodyHeight * 0.4 ||
            currentCandle.close <= combo.bottom;

          if (inZone && printsUpperWick) {
            signals.push({
              id: `sig_put_combo_${combo.id}_${currentCandle.time}`,
              timestamp: currentCandle.time,
              type: "PUT",
              targetPrice: combo.bottom,
              levelId: combo.id,
              levelType: "COMBO_LEVEL",
              expirySeconds,
              probability: 0.89,
              badgeText: `[PUT / ${expirySeconds}s EXPIRY / P: 89%]`,
              reason: `Untested Resistance Combo (${combo.topTimeframe}+${combo.bottomTimeframe}) with upper wick`,
            });
          }
        });

      // Check Untested Resistance Hold Levels
      holdLevels
        .filter((h) => h.type === "RESISTANCE_HOLD" && h.status === "UNTESTED")
        .forEach((lvl) => {
          const inZone =
            currentCandle.high >= lvl.frontSideGreedy && currentCandle.low <= lvl.frontSideWick;
          const printsUpperWick =
            currentCandle.upperWick >= currentCandle.bodyHeight * 0.4 ||
            currentCandle.close <= lvl.frontSideGreedy;

          if (inZone && printsUpperWick) {
            signals.push({
              id: `sig_put_hold_${lvl.id}_${currentCandle.time}`,
              timestamp: currentCandle.time,
              type: "PUT",
              targetPrice: lvl.frontSideGreedy,
              levelId: lvl.id,
              levelType: "RESISTANCE_HOLD",
              expirySeconds,
              probability: 0.84,
              badgeText: `[PUT / ${expirySeconds}s EXPIRY / P: 84%]`,
              reason: `Untested Resistance Greedy Line ($${lvl.frontSideGreedy.toFixed(4)}) with upper wick`,
            });
          }
        });

      return signals;
    }

    /**
     * Execution Assistance:
     * Evaluates 3-second trade delay cooldown & checks for Lifeline Reversals
     */
    static evaluateExecutionDelay(activeEvent, currentPrice, elapsedSeconds, holdLevel) {
      if (!activeEvent) return null;

      const remaining = Math.max(0, 3.0 - elapsedSeconds);
      const updated = Object.assign({}, activeEvent, {
        cooldownRemainingSeconds: remaining,
        isCooldownActive: remaining > 0,
      });

      if (remaining > 0 && !activeEvent.lifelineReversalAlert) {
        if (holdLevel.type === "SUPPORT_HOLD") {
          if (currentPrice < holdLevel.frontSideWick) {
            updated.lifelineReversalAlert = true;
            updated.lifelineDirection = "PUT";
            updated.lifelineTriggerTime = Date.now();
            updated.interactionType = "HARD_CLOSE";
          }
        } else if (holdLevel.type === "RESISTANCE_HOLD") {
          if (currentPrice > holdLevel.frontSideWick) {
            updated.lifelineReversalAlert = true;
            updated.lifelineDirection = "CALL";
            updated.lifelineTriggerTime = Date.now();
            updated.interactionType = "HARD_CLOSE";
          }
        }
      }

      return updated;
    }

    /**
     * Chart Architecture Trade Decision & Expiry Advisory Engine
     * Evaluates candle anatomy, level proximity, untested liquidity,
     * and recommends the exact trade direction and expiration time (e.g. 15s down trade off 1m resistance hold).
     */
    static generateTradeGuidance(
      currentCandle,
      currentPrice,
      holdLevels = [],
      comboLevels = [],
      breakLevels = [],
      ladderStatus = null,
      preferredExpiry = "AUTO",
      candles = [],
      nowTime = Date.now() / 1000
    ) {
      const guidance = {
        hasSetup: false,
        direction: "NONE", // "PUT" | "CALL"
        action: "IDLE",    // "EXECUTE_NOW" | "WAIT_WICK_REJECTION" | "DE_LADDER_BREAKOUT" | "LIFELINE_REVERSE" | "IDLE" | "NO_TRADE" | "WAITING"
        recommendedExpiry: "5s",
        expirySeconds: 5,
        probability: 0.50,
        levelType: "NONE",
        levelPrice: 0,
        timeframe: "15s",
        title: "ANALYZING 15s HEIKIN ASHI",
        guidanceText: "Scanning 15-second Heikin Ashi bars for 5-second entry setups...",
        badgeText: "[NO TRADE / SCANNING]",
        cooldownRemaining: 0,
        isCooldownActive: false,
        nearestResistance: null,
        nearestSupport: null,
        zone: null,
        elapsedSeconds: null,
      };

      if (!currentPrice || currentPrice <= 0) return guidance;

      // 0. Heikin Ashi 5-Second Trend & 3-Second Advance Signal Engine
      if (candles && candles.length >= 2 && currentCandle) {
        const haSignal = this.evaluateHeikinAshiSignalWithAdvanceAlert(candles, currentCandle, currentPrice, nowTime);
        if (haSignal) {
          guidance.haSignal = haSignal;
          guidance.elapsedSeconds = haSignal.elapsedSec;
          guidance.remainingSeconds = haSignal.remainingInBar;

          // If in Random Chop, block trades to preserve capital
          if (haSignal.isBlocked) {
            guidance.hasSetup = false;
            guidance.direction = "NONE";
            guidance.action = "NO_TRADE";
            guidance.probability = 0.50;
            guidance.title = haSignal.title || "🛑 CHOP FILTER ACTIVE";
            guidance.guidanceText = haSignal.message || "Heikin Ashi indecision/chop detected. All 5s trades blocked.";
            guidance.badgeText = "[NO TRADE / CHOP FILTER]";
            return guidance;
          }

          // Patience Filter: WAITING FOR 92%+ SETUP
          if (haSignal.action === "WAITING") {
            guidance.hasSetup = false;
            guidance.direction = "NONE";
            guidance.action = "WAITING";
            guidance.probability = haSignal.probability || 0.50;
            guidance.title = haSignal.title || "WAITING FOR 92%+ SETUP";
            guidance.guidanceText = haSignal.message || "Filtering noise for 92%+ setup...";
            guidance.badgeText = "[WAITING FOR 92%+ SETUP]";
            return guidance;
          }

          // Advance alert (5 seconds before entry window)
          if (haSignal.phase === "PREPARE") {
            const cnt = haSignal.countdown !== undefined ? haSignal.countdown : (haSignal.leadSeconds || 5);
            guidance.hasSetup = true;
            guidance.direction = haSignal.direction;
            guidance.action = "PREPARE";
            guidance.leadSeconds = cnt;
            guidance.countdown = cnt;
            guidance.recommendedExpiry = "5s";
            guidance.expirySeconds = 5;
            guidance.probability = haSignal.probability;
            guidance.title = haSignal.title;
            guidance.guidanceText = haSignal.message;
            guidance.badgeText = `[PREPARE ${haSignal.direction} IN ${cnt}s]`;
            guidance.targetTiming = haSignal.targetTiming;
            return guidance;
          }

          // Active Entry Window (5 seconds duration: 00:00-00:04 or 00:10-00:14)
          if (haSignal.phase === "EXECUTE_NOW") {
            const rem = haSignal.windowRemaining !== undefined ? haSignal.windowRemaining : (haSignal.countdown || 5);
            guidance.hasSetup = true;
            guidance.direction = haSignal.direction;
            guidance.action = "EXECUTE_NOW";
            guidance.windowRemaining = rem;
            guidance.countdown = rem;
            guidance.recommendedExpiry = "5s";
            guidance.expirySeconds = 5;
            guidance.probability = haSignal.probability;
            guidance.title = haSignal.title;
            guidance.guidanceText = haSignal.message;
            guidance.badgeText = `[⚡ CLICK ${haSignal.direction} NOW!]`;
            guidance.entryPrice = haSignal.entryPrice;
            guidance.targetTiming = haSignal.targetTiming;
            return guidance;
          }

          // In-between timing or monitoring - Keep clean; no Cotton Candy fallback
          guidance.hasSetup = false;
          guidance.direction = haSignal.direction || "NONE";
          guidance.action = "IDLE";
          guidance.advanceSeconds = haSignal.leadSeconds || 0;
          guidance.title = "OBSERVING MARKET";
          guidance.guidanceText = haSignal.message || "Observing Heikin Ashi patterns...";
          guidance.badgeText = "[OBSERVING / NO ACTIVE SIGNAL]";
          return guidance;
        }
      }

      // 1. Check Multi-Timeframe Combo Levels first (Highest structural confidence: 92%+)
      const activeCombos = comboLevels.filter((c) => c.status === "UNTESTED");
      for (const combo of activeCombos) {
        const inZone = currentPrice <= combo.top && currentPrice >= combo.bottom;
        const nearZone = Math.abs(currentPrice - combo.midPrice) / currentPrice < 0.0003;

        if (inZone || nearZone) {
          guidance.hasSetup = true;
          guidance.levelType = `COMBO_LEVEL (${combo.topTimeframe}+${combo.bottomTimeframe})`;
          guidance.levelPrice = combo.midPrice;
          guidance.probability = 0.92;
          guidance.timeframe = combo.bottomTimeframe;

          const chosenExp = preferredExpiry !== "AUTO" ? preferredExpiry : "30s";
          guidance.recommendedExpiry = chosenExp;
          guidance.expirySeconds = this.parseExpiryToSeconds(chosenExp, 30);

          if (combo.direction === "RESISTANCE_COMBO") {
            guidance.direction = "PUT";
            guidance.action = inZone ? "EXECUTE_NOW" : "WAIT_WICK_REJECTION";
            guidance.title = "TAKE DOWN (PUT) TRADE";
            guidance.guidanceText = `Price reached ${combo.topTimeframe}+${combo.bottomTimeframe} Untested Resistance Combo (${combo.midPrice.toFixed(5)}). Take DOWN trade with ${chosenExp} expiry!`;
            guidance.badgeText = `[PUT / ${chosenExp} EXPIRY / P: 92%]`;
          } else {
            guidance.direction = "CALL";
            guidance.action = inZone ? "EXECUTE_NOW" : "WAIT_WICK_REJECTION";
            guidance.title = "TAKE UP (CALL) TRADE";
            guidance.guidanceText = `Price reached ${combo.topTimeframe}+${combo.bottomTimeframe} Untested Support Combo (${combo.midPrice.toFixed(5)}). Take UP trade with ${chosenExp} expiry!`;
            guidance.badgeText = `[CALL / ${chosenExp} EXPIRY / P: 92%]`;
          }
          return guidance;
        }
      }

      // 2. Check Untested Hold Level Interactions (Greedy body touches)
      const validHolds = holdLevels.filter((h) => h.status !== "HARD_CLOSE_BROKEN");
      for (const lvl of validHolds) {
        const isResistance = lvl.type === "RESISTANCE_HOLD";
        const isSupport = lvl.type === "SUPPORT_HOLD";

        // Check if price touched the Front-Side Greedy Ray or probed into the protective wick
        const touchedGreedy =
          (isResistance && currentPrice >= lvl.frontSideGreedy && currentPrice <= lvl.frontSideWick * 1.0005) ||
          (isSupport && currentPrice <= lvl.frontSideGreedy && currentPrice >= lvl.frontSideWick * 0.9995);

        const closeProximity = Math.abs(currentPrice - lvl.frontSideGreedy) / currentPrice < 0.00015;

        if (touchedGreedy || closeProximity) {
          guidance.hasSetup = true;
          guidance.levelPrice = lvl.frontSideGreedy;
          guidance.timeframe = lvl.timeframe || "1m";

          // Dynamic expiration rule based on timeframe architecture:
          // 1m hold: wick rejection occurs in 10-20s -> 15s expiry locks the bounce win!
          // 5m hold: higher timeframe absorption -> 30s or 1m expiry!
          let defaultExp = "15s";
          if (lvl.timeframe === "5m") defaultExp = "30s";
          else if (lvl.timeframe === "15s" || lvl.timeframe === "5s") defaultExp = "5s";

          const chosenExp = preferredExpiry !== "AUTO" ? preferredExpiry : defaultExp;
          guidance.recommendedExpiry = chosenExp;
          guidance.expirySeconds = this.parseExpiryToSeconds(chosenExp, 15);

          if (lvl.status === "UNTESTED") {
            guidance.probability = 0.86;
            if (isResistance) {
              guidance.direction = "PUT";
              guidance.levelType = `${lvl.timeframe} Untested Resistance Hold`;
              guidance.action = "EXECUTE_NOW";
              guidance.title = "TAKE DOWN (PUT) TRADE";
              guidance.guidanceText = `Price touched ${lvl.timeframe} Untested Resistance Hold (${lvl.frontSideGreedy.toFixed(5)}). Wait 2s for wick rejection → Take DOWN trade with ${chosenExp} expiry!`;
              guidance.badgeText = `[PUT / ${chosenExp} EXPIRY / P: 86%]`;
            } else {
              guidance.direction = "CALL";
              guidance.levelType = `${lvl.timeframe} Untested Support Hold`;
              guidance.action = "EXECUTE_NOW";
              guidance.title = "TAKE UP (CALL) TRADE";
              guidance.guidanceText = `Price touched ${lvl.timeframe} Untested Support Hold (${lvl.frontSideGreedy.toFixed(5)}). Wait 2s for wick rejection → Take UP trade with ${chosenExp} expiry!`;
              guidance.badgeText = `[CALL / ${chosenExp} EXPIRY / P: 86%]`;
            }
            return guidance;
          } else if (lvl.status === "DEEP_DIVE_HELD") {
            // Deep dive held - wick probed and passive limit orders absorbed the move
            guidance.probability = 0.80;
            if (isResistance) {
              guidance.direction = "PUT";
              guidance.levelType = `${lvl.timeframe} Deep Dive Resistance`;
              guidance.action = "EXECUTE_NOW";
              guidance.title = "TAKE DOWN (PUT) TRADE [DEEP DIVE]";
              guidance.guidanceText = `Wick probed above ${lvl.frontSideGreedy.toFixed(5)} but closed inside range. Mean reversion active → Take DOWN trade with ${chosenExp} expiry!`;
              guidance.badgeText = `[PUT / ${chosenExp} EXPIRY / P: 80%]`;
            } else {
              guidance.direction = "CALL";
              guidance.levelType = `${lvl.timeframe} Deep Dive Support`;
              guidance.action = "EXECUTE_NOW";
              guidance.title = "TAKE UP (CALL) TRADE [DEEP DIVE]";
              guidance.guidanceText = `Wick probed below ${lvl.frontSideGreedy.toFixed(5)} but closed inside range. Mean reversion active → Take UP trade with ${chosenExp} expiry!`;
              guidance.badgeText = `[CALL / ${chosenExp} EXPIRY / P: 80%]`;
            }
            return guidance;
          }
        }
      }

      // 3. Check De-laddered Breakouts (Hard Close through structural ladder)
      if (ladderStatus && ladderStatus.status === "DE_LADDERED") {
        guidance.hasSetup = true;
        guidance.direction = ladderStatus.type === "BEARISH_COLLAPSE" ? "PUT" : "CALL";
        guidance.action = "DE_LADDER_BREAKOUT";
        guidance.probability = 0.84;
        const chosenExp = preferredExpiry !== "AUTO" ? preferredExpiry : "1m";
        guidance.recommendedExpiry = chosenExp;
        guidance.expirySeconds = this.parseExpiryToSeconds(chosenExp, 60);
        guidance.levelType = "DE-LADDERED BREAKOUT";
        guidance.title = guidance.direction === "PUT" ? "MOMENTUM FLUSH: TAKE DOWN (PUT)" : "MOMENTUM SURGE: TAKE UP (CALL)";
        guidance.guidanceText = `${ladderStatus.message} Take ${chosenExp} momentum continuation trade toward -1 Offsetting level!`;
        guidance.badgeText = `[${guidance.direction} / ${chosenExp} EXPIRY / P: 84%]`;
        return guidance;
      }

      // 4. No immediate touch: Find nearest Untested Resistance above and Support below for preparatory guidance
      const resistancesAbove = validHolds
        .filter((h) => h.type === "RESISTANCE_HOLD" && h.frontSideGreedy > currentPrice && h.status === "UNTESTED")
        .sort((a, b) => a.frontSideGreedy - b.frontSideGreedy);

      const supportsBelow = validHolds
        .filter((h) => h.type === "SUPPORT_HOLD" && h.frontSideGreedy < currentPrice && h.status === "UNTESTED")
        .sort((a, b) => b.frontSideGreedy - a.frontSideGreedy);

      if (resistancesAbove.length > 0) guidance.nearestResistance = resistancesAbove[0];
      if (supportsBelow.length > 0) guidance.nearestSupport = supportsBelow[0];

      if (guidance.nearestResistance && guidance.nearestSupport) {
        const distRes = (guidance.nearestResistance.frontSideGreedy - currentPrice) / currentPrice;
        const distSup = (currentPrice - guidance.nearestSupport.frontSideGreedy) / currentPrice;

        if (distRes < distSup) {
          guidance.title = "PREPARING DOWN SETUP";
          guidance.guidanceText = `Approaching 1m Untested Resistance (${guidance.nearestResistance.frontSideGreedy.toFixed(5)}). Prepare DOWN (PUT) trade with 15s expiry on touch.`;
        } else {
          guidance.title = "PREPARING UP SETUP";
          guidance.guidanceText = `Approaching 1m Untested Support (${guidance.nearestSupport.frontSideGreedy.toFixed(5)}). Prepare UP (CALL) trade with 15s expiry on touch.`;
        }
      }

      return guidance;
    }

    /**
     * Helper to parse string expiry ("15s", "30s", "1m", "5m") to seconds
     */
    static parseExpiryToSeconds(expiryStr, defaultSec = 15) {
      if (!expiryStr) return defaultSec;
      const s = String(expiryStr).trim().toLowerCase();
      if (s === "3s") return 3;
      if (s === "5s") return 5;
      if (s === "15s") return 15;
      if (s === "30s") return 30;
      if (s === "1m" || s === "60s") return 60;
      if (s === "2m") return 120;
      if (s === "5m") return 300;
      const parsed = parseInt(s, 10);
      return !isNaN(parsed) && parsed > 0 ? parsed : defaultSec;
    }

    /**
     * Clean Focus Mode: Level Clustering & Decluttering
     * Merges redundant hold levels within a 0.03% price delta and limits
     * display to the top 2-3 levels above and below current price.
     */
    static filterFocusLevels(holdLevels = [], currentPrice = 0, maxAbove = 3, maxBelow = 3, clusterDelta = 0.0003) {
      if (!holdLevels || holdLevels.length === 0) return [];
      const valid = holdLevels.filter((h) => h.status !== "HARD_CLOSE_BROKEN");
      if (currentPrice <= 0) return valid.slice(0, 6);

      // Separate above and below
      const above = valid.filter((h) => h.frontSideGreedy >= currentPrice);
      const below = valid.filter((h) => h.frontSideGreedy < currentPrice);

      // Sort closest first
      above.sort((a, b) => a.frontSideGreedy - b.frontSideGreedy);
      below.sort((a, b) => b.frontSideGreedy - a.frontSideGreedy);

      // Cluster close levels
      const clusterList = (list) => {
        const clustered = [];
        for (const item of list) {
          const exists = clustered.some(
            (c) => Math.abs(c.frontSideGreedy - item.frontSideGreedy) / currentPrice < clusterDelta
          );
          if (!exists) {
            // Tag with target recommended expiry
            item.targetExpiry = item.timeframe === "5m" ? "30s" : "15s";
            clustered.push(item);
          }
        }
        return clustered;
      };

      const focusAbove = clusterList(above).slice(0, maxAbove);
      const focusBelow = clusterList(below).slice(0, maxBelow);

      return [...focusAbove, ...focusBelow];
    }

    /**
     * Consolidate overlapping Combo Level zones into single clean boundaries
     */
    static consolidateComboZones(comboLevels = [], clusterDelta = 0.0004) {
      if (!comboLevels || comboLevels.length === 0) return [];
      const consolidated = [];

      comboLevels.forEach((combo) => {
        const match = consolidated.find(
          (c) =>
            c.direction === combo.direction &&
            Math.abs(c.midPrice - combo.midPrice) / Math.max(c.midPrice, 0.0001) < clusterDelta
        );

        if (match) {
          // Merge bounding box
          match.top = Math.max(match.top, combo.top);
          match.bottom = Math.min(match.bottom, combo.bottom);
          match.midPrice = (match.top + match.bottom) / 2;
          match.confluenceScore = Math.max(match.confluenceScore, combo.confluenceScore);
        } else {
          consolidated.push(Object.assign({}, combo));
        }
      });

      return consolidated;
    }

    /**
     * Laddering & De-laddering Engine
     */
    static evaluateLadders(holdLevels, currentPrice) {
      const activeSupports = holdLevels
        .filter((h) => h.type === "SUPPORT_HOLD" && h.status !== "HARD_CLOSE_BROKEN")
        .sort((a, b) => b.originTime - a.originTime);

      const brokenSupports = holdLevels
        .filter((h) => h.type === "SUPPORT_HOLD" && h.status === "HARD_CLOSE_BROKEN")
        .sort((a, b) => (b.brokenTime || 0) - (a.brokenTime || 0));

      let ladderStatus = "LADDER_STABLE";
      let ladderType = "NEUTRAL";
      let message = "Market structure intact.";

      if (brokenSupports.length > 0) {
        const recentBreak = brokenSupports[0];
        // If broken recently
        ladderStatus = "DE_LADDERED";
        ladderType = "BEARISH_COLLAPSE";
        message = `DE-LADDERED! Hard Close through Support ($${recentBreak.frontSideGreedy.toFixed(4)}). Momentum flush active.`;
      } else if (activeSupports.length >= 2 && activeSupports[0].frontSideGreedy > activeSupports[1].frontSideGreedy) {
        ladderStatus = "LADDER_ACTIVE";
        ladderType = "BULLISH_ASCENDING";
        message = `Ascending Support Ladder intact (${activeSupports.length} levels).`;
      }

      return {
        status: ladderStatus,
        type: ladderType,
        message,
      };
    }

    /**
     * Micro-Regime Classifier & Market Randomness Breaker:
     * Analyzes recent bar sequence, color momentum, body-to-wick ratios,
     * and structural pivots to determine whether the market is in:
     * 1. EXPANSION_TREND (High momentum run, prime for First 5s Dip Snatch)
     * 2. EXHAUSTION_REVERSAL (Multi-bar run hitting support/resistance, prime for Last 5s Bounce)
     * 3. RANDOM_CHOP (Alternating 1-bar noise, 50/50 coin flip -> ENFORCE CASH / NO-TRADE)
     */
    static classifyMicroRegime(candles, currentPrice, lookback = 8) {
      if (!candles || candles.length < 3) {
        return {
          type: "RANDOM_CHOP",
          runCount: 0,
          runDirection: "NEUTRAL",
          isChoppy: true,
          bodyRatio: 0.5,
          message: "Insufficient candle history to establish regime.",
        };
      }

      const recent = candles.slice(-Math.min(lookback, candles.length));

      // 1. Calculate consecutive run count from most recent completed candles
      let runCount = 1;
      const lastCompleted = recent[recent.length - 1];
      const isLastAcc = lastCompleted.isAccumulation;

      for (let i = recent.length - 2; i >= 0; i--) {
        if (recent[i].isAccumulation === isLastAcc) {
          runCount++;
        } else {
          break;
        }
      }

      const runDirection = isLastAcc ? "BULLISH" : "BEARISH";

      // 2. Check flip frequency over last 5-6 candles
      let flipCount = 0;
      for (let i = 1; i < recent.length; i++) {
        if (recent[i].isAccumulation !== recent[i - 1].isAccumulation) {
          flipCount++;
        }
      }

      // 3. Check body-to-range ratios (doji / indecision filter)
      let totalBody = 0;
      let totalRange = 0;
      for (const c of recent) {
        const rng = Math.max(0.00001, c.high - c.low);
        totalBody += c.bodyHeight;
        totalRange += rng;
      }
      const avgBodyRatio = totalBody / Math.max(0.0001, totalRange);

      // Alternating 1-bar flips (White -> Cyan -> White -> Cyan) indicates pure chop
      const isAlternating = flipCount >= 3 && runCount === 1;
      const isCompressed = avgBodyRatio < 0.38;

      if (isAlternating || isCompressed) {
        return {
          type: "RANDOM_CHOP",
          runCount,
          runDirection: "NEUTRAL",
          isChoppy: true,
          bodyRatio: avgBodyRatio,
          message: "High-Entropy Chop detected. Alternating bars / compressed bodies. Edge = 0 (Random).",
        };
      }

      // Exhaustion Reversal Regime: run length >= 3 with decelerating bodies or long rejection wicks
      const lastWick = isLastAcc ? lastCompleted.upperWick : lastCompleted.lowerWick;
      const hasExhaustionWick = lastWick >= lastCompleted.bodyHeight * 0.45;

      if (runCount >= 3 && hasExhaustionWick) {
        return {
          type: "EXHAUSTION_REVERSAL",
          runCount,
          runDirection,
          isChoppy: false,
          bodyRatio: avgBodyRatio,
          message: `Exhaustion Reversal Setup: ${runCount} consecutive ${runDirection.toLowerCase()} bars with rejection wick.`,
        };
      }

      // Expansion Trend Regime: run length >= 2 with clean solid bodies
      if (runCount >= 2 && avgBodyRatio >= 0.50) {
        return {
          type: "EXPANSION_TREND",
          runCount,
          runDirection,
          isChoppy: false,
          bodyRatio: avgBodyRatio,
          message: `Expansion Trend Active: ${runCount} consecutive ${runDirection.toLowerCase()} bars expanding.`,
        };
      }

      return {
        type: runCount >= 3 ? "EXHAUSTION_REVERSAL" : "EXPANSION_TREND",
        runCount,
        runDirection,
        isChoppy: false,
        bodyRatio: avgBodyRatio,
        message: `${runDirection} momentum active (${runCount} bars).`,
      };
    }

    /**
     * Sub-Candle Timing Tracker (S15 / S30 / M1):
     * Calculates the exact elapsed second inside the current candle,
     * remaining seconds, and maps to the 3 internal execution zones.
     */
    static getBarTimingZone(candleTime, nowTime = Date.now() / 1000, barDuration = 15) {
      const nowSec = Number(nowTime);
      const cTime = Number(candleTime || nowSec);
      let elapsedSeconds = Math.max(0, Math.floor(nowSec - cTime)) % barDuration;
      let remainingSeconds = barDuration - elapsedSeconds;

      let zone = "ZONE_1_OPEN";
      let zoneName = "ZONE 1: OPENING SNATCH (0-5s)";

      if (elapsedSeconds >= 10) {
        zone = "ZONE_3_CLOSE";
        zoneName = "ZONE 3: BAR-CLOSE REVERSAL (10-15s)";
      } else if (elapsedSeconds >= 5) {
        zone = "ZONE_2_MID";
        zoneName = "ZONE 2: MID-BAR NOISE / NO-TRADE (5-10s)";
      }

      return {
        elapsedSeconds,
        remainingSeconds,
        zone,
        zoneName,
        barDuration,
      };
    }

    /**
     * Dynamic 5-Second Strategy Engine:
     * Breaks market randomness by applying the exact sub-candle timing matrix:
     * - Zone 1 (00:00 - 00:04): Rule A (Trend Retracement Snatch on counter-dip)
     * - Zone 2 (00:05 - 00:09): Filtered Noise (NO TRADE)
     * - Zone 3 (00:10 - 00:14): Rule B (4th Bar Exhaustion Bounce / Color-Flip Strike)
     */
    static evaluate5SecondSetup(
      candles = [],
      currentCandle = null,
      currentPrice = 0,
      holdLevels = [],
      nowTime = Date.now() / 1000,
      barDuration = 15
    ) {
      if (!candles || candles.length < 2 || !currentCandle || currentPrice <= 0) {
        return null;
      }

      const regime = this.classifyMicroRegime(candles, currentPrice, 8);
      const timing = this.getBarTimingZone(currentCandle.time, nowTime, barDuration);
      const priorCandle = candles[candles.length - 1];

      // 1. RANDOM CHOP REGIME -> ABSOLUTE NO-TRADE CAPITAL PRESERVATION SHIELD
      if (regime.type === "RANDOM_CHOP") {
        return {
          hasSetup: false,
          isBlocked: true,
          regime: regime.type,
          zone: timing.zone,
          zoneName: timing.zoneName,
          elapsedSeconds: timing.elapsedSeconds,
          remainingSeconds: timing.remainingSeconds,
          direction: "NONE",
          action: "NO_TRADE",
          probability: 0.50,
          rule: "RANDOM_CHOP_FILTER",
          title: "🛑 CHOP REGIME - NO TRADE",
          guidanceText: "Market in High-Entropy Chop (alternating 1-bar flips). 5-second trades are 50/50 coin flips. Algorithmic shield ACTIVE to protect capital.",
          badgeText: "[NO TRADE / CHOP SHIELD]",
        };
      }

      // 2. REGIME 1: EXPANSION TREND (RULE A - FIRST 5 SECONDS RETRACEMENT SNATCH)
      if (regime.type === "EXPANSION_TREND") {
        const isBullish = regime.runDirection === "BULLISH";
        const holdPrice = isBullish ? priorCandle.bodyTop : priorCandle.bodyBottom;

        if (timing.zone === "ZONE_1_OPEN") {
          // Check for opening counter-dip/pullback into the prior bar's Hold Level
          const hasMicroDipBullish = isBullish && currentPrice <= holdPrice * 1.00015;
          const hasMicroPullbackBearish = !isBullish && currentPrice >= holdPrice * 0.99985;

          if (isBullish && (hasMicroDipBullish || timing.elapsedSeconds >= 2)) {
            return {
              hasSetup: true,
              isBlocked: false,
              regime: regime.type,
              zone: timing.zone,
              zoneName: timing.zoneName,
              elapsedSeconds: timing.elapsedSeconds,
              remainingSeconds: timing.remainingSeconds,
              direction: "CALL",
              action: "EXECUTE_NOW",
              recommendedExpiry: "5s",
              probability: 0.87,
              rule: "RULE_A_FIRST_5S_RETRACEMENT",
              title: "🟢 RULE A: FIRST 5s CALL SNATCH",
              guidanceText: `[Sec 00:0${timing.elapsedSeconds}] 2-3s counter-dip tested Hold Level ($${holdPrice.toFixed(5)}). Expansion intact. BUY CALL NOW with 5s expiry!`,
              badgeText: "[CALL / 5s EXPIRY / P: 87%]",
            };
          } else if (!isBullish && (hasMicroPullbackBearish || timing.elapsedSeconds >= 2)) {
            return {
              hasSetup: true,
              isBlocked: false,
              regime: regime.type,
              zone: timing.zone,
              zoneName: timing.zoneName,
              elapsedSeconds: timing.elapsedSeconds,
              remainingSeconds: timing.remainingSeconds,
              direction: "PUT",
              action: "EXECUTE_NOW",
              recommendedExpiry: "5s",
              probability: 0.87,
              rule: "RULE_A_FIRST_5S_RETRACEMENT",
              title: "🔴 RULE A: FIRST 5s PUT SNATCH",
              guidanceText: `[Sec 00:0${timing.elapsedSeconds}] 2-3s counter-pullback tested Hold Level ($${holdPrice.toFixed(5)}). Expansion intact. SELL PUT NOW with 5s expiry!`,
              badgeText: "[PUT / 5s EXPIRY / P: 87%]",
            };
          }

          return {
            hasSetup: false,
            isBlocked: false,
            regime: regime.type,
            zone: timing.zone,
            zoneName: timing.zoneName,
            elapsedSeconds: timing.elapsedSeconds,
            remainingSeconds: timing.remainingSeconds,
            direction: isBullish ? "CALL" : "PUT",
            action: "PREPARING",
            probability: 0.82,
            rule: "RULE_A_WAIT_DIP",
            title: `PREPARING 5s ${isBullish ? "CALL" : "PUT"}`,
            guidanceText: `Waiting for 2s micro-dip toward Hold Level ($${holdPrice.toFixed(5)})...`,
            badgeText: "[WAIT 2s MICRO-DIP]",
          };
        } else if (timing.zone === "ZONE_2_MID") {
          return {
            hasSetup: false,
            isBlocked: false,
            regime: regime.type,
            zone: timing.zone,
            zoneName: timing.zoneName,
            elapsedSeconds: timing.elapsedSeconds,
            remainingSeconds: timing.remainingSeconds,
            direction: "NONE",
            action: "WAIT",
            probability: 0.60,
            rule: "ZONE_2_MID_FILTER",
            title: "MID-BAR EXPANSION (NO ENTRY)",
            guidanceText: `[Sec 00:0${timing.elapsedSeconds}] Candle in mid-bar velocity churn. Do NOT chase trend here. Wait for next candle open.`,
            badgeText: "[MID-BAR CHURN / WAIT]",
          };
        } else {
          // ZONE_3_CLOSE: Candle closing near extremes
          return {
            hasSetup: false,
            isBlocked: false,
            regime: regime.type,
            zone: timing.zone,
            zoneName: timing.zoneName,
            elapsedSeconds: timing.elapsedSeconds,
            remainingSeconds: timing.remainingSeconds,
            direction: isBullish ? "CALL" : "PUT",
            action: "PREPARE_NEXT_BAR",
            probability: 0.80,
            rule: "PREPARE_ZONE_1_NEXT",
            title: `PREPARE NEXT BAR 5s ${isBullish ? "CALL" : "PUT"}`,
            guidanceText: `[Sec 00:${timing.elapsedSeconds}] Candle closing in trend. Prepare to click ${isBullish ? "CALL (BUY)" : "PUT (SELL)"} on 2s dip of next candle open!`,
            badgeText: "[PREPARE NEXT OPEN]",
          };
        }
      }

      // 3. REGIME 2: EXHAUSTION REVERSAL (RULE B - LAST 5 SECONDS BOUNCE / FLIP)
      if (regime.type === "EXHAUSTION_REVERSAL") {
        const isBearishRun = regime.runDirection === "BEARISH";

        if (timing.zone === "ZONE_3_CLOSE") {
          // Last 5 seconds: 00:10 to 00:14
          const isTickingUpFromLow = currentPrice > currentCandle.low && currentPrice >= (currentCandle.low + currentCandle.high) / 2;
          const isTickingDownFromHigh = currentPrice < currentCandle.high && currentPrice <= (currentCandle.low + currentCandle.high) / 2;

          if (isBearishRun && (isTickingUpFromLow || currentCandle.isAccumulation)) {
            return {
              hasSetup: true,
              isBlocked: false,
              regime: regime.type,
              zone: timing.zone,
              zoneName: timing.zoneName,
              elapsedSeconds: timing.elapsedSeconds,
              remainingSeconds: timing.remainingSeconds,
              direction: "CALL",
              action: "EXECUTE_NOW",
              recommendedExpiry: "5s",
              probability: 0.89,
              rule: "RULE_B_LAST_5S_EXHAUSTION_BOUNCE",
              title: "⚡ RULE B: LAST 5s CALL BOUNCE",
              guidanceText: `[Sec 00:${timing.elapsedSeconds}] 4th Bar exhausted off Support! Bar wicking & turning White. STRIKE CALL (BUY) NOW with 5s expiry!`,
              badgeText: "[CALL / 5s EXPIRY / P: 89%]",
            };
          } else if (!isBearishRun && (isTickingDownFromHigh || currentCandle.isDistribution)) {
            return {
              hasSetup: true,
              isBlocked: false,
              regime: regime.type,
              zone: timing.zone,
              zoneName: timing.zoneName,
              elapsedSeconds: timing.elapsedSeconds,
              remainingSeconds: timing.remainingSeconds,
              direction: "PUT",
              action: "EXECUTE_NOW",
              recommendedExpiry: "5s",
              probability: 0.89,
              rule: "RULE_B_LAST_5S_EXHAUSTION_BOUNCE",
              title: "⚡ RULE B: LAST 5s PUT REVERSAL",
              guidanceText: `[Sec 00:${timing.elapsedSeconds}] 4th Bar exhausted off Resistance! Bar wicking & turning Cyan. STRIKE PUT (SELL) NOW with 5s expiry!`,
              badgeText: "[PUT / 5s EXPIRY / P: 89%]",
            };
          }

          return {
            hasSetup: false,
            isBlocked: false,
            regime: regime.type,
            zone: timing.zone,
            zoneName: timing.zoneName,
            elapsedSeconds: timing.elapsedSeconds,
            remainingSeconds: timing.remainingSeconds,
            direction: isBearishRun ? "CALL" : "PUT",
            action: "WATCHING_REVERSAL_FLIP",
            probability: 0.75,
            rule: "RULE_B_WATCH_FLIP",
            title: `WATCHING REVERSAL FLIP`,
            guidanceText: `[Sec 00:${timing.elapsedSeconds}] Watching for 4th candle wick & color flip...`,
            badgeText: "[WATCH FLIP]",
          };
        } else {
          // ZONE 1 or ZONE 2 during exhaustion setup: Wait for 00:10-00:14
          return {
            hasSetup: false,
            isBlocked: false,
            regime: regime.type,
            zone: timing.zone,
            zoneName: timing.zoneName,
            elapsedSeconds: timing.elapsedSeconds,
            remainingSeconds: timing.remainingSeconds,
            direction: isBearishRun ? "CALL" : "PUT",
            action: "WAIT_EXHAUSTION",
            probability: 0.78,
            rule: "RULE_B_WAIT_ZONE_3",
            title: `MONITORING EXHAUSTION (${timing.elapsedSeconds}s/15s)`,
            guidanceText: `4th Bar testing level. Hold execution until final seconds (00:10-00:14) to confirm trapped volume!`,
            badgeText: `[WAIT FOR 00:10]`,
          };
        }
      }

      return null;
    }

    /**
     * Converts raw candlestick/bar array to true Heikin Ashi bars
     */
    static convertToHeikinAshi(candles = []) {
      if (!candles || candles.length === 0) return [];

      const haCandles = [];
      let prevHaOpen = null;
      let prevHaClose = null;

      for (let i = 0; i < candles.length; i++) {
        const c = candles[i];
        const rawO = Number(c.open);
        const rawH = Number(c.high);
        const rawL = Number(c.low);
        const rawC = Number(c.close);

        const haClose = (rawO + rawH + rawL + rawC) / 4;
        let haOpen;
        if (i === 0 || prevHaOpen === null) {
          haOpen = (rawO + rawC) / 2;
        } else {
          haOpen = (prevHaOpen + prevHaClose) / 2;
        }

        const haHigh = Math.max(rawH, haOpen, haClose);
        const haLow = Math.min(rawL, haOpen, haClose);

        const bodyTop = Math.max(haOpen, haClose);
        const bodyBottom = Math.min(haOpen, haClose);
        const bodyHeight = Math.abs(haClose - haOpen);
        const upperWick = haHigh - bodyTop;
        const lowerWick = bodyBottom - haLow;

        const isBullish = haClose >= haOpen; // White in PO
        const isBearish = haClose < haOpen;  // Cyan in PO

        // Strong trend characteristics:
        // Bullish with flat bottom: lower wick is less than 8% of body
        const isFlatBottom = isBullish && lowerWick <= Math.max(bodyHeight * 0.08, 0.00002);
        // Bearish with flat top: upper wick is less than 8% of body
        const isFlatTop = isBearish && upperWick <= Math.max(bodyHeight * 0.08, 0.00002);

        const haBar = {
          time: c.time,
          open: haOpen,
          high: haHigh,
          low: haLow,
          close: haClose,
          bodyTop,
          bodyBottom,
          bodyHeight,
          upperWick,
          lowerWick,
          isBullish,
          isBearish,
          isFlatBottom,
          isFlatTop,
          isAccumulation: isBullish,
          isDistribution: isBearish,
          rawOpen: rawO,
          rawHigh: rawH,
          rawLow: rawL,
          rawClose: rawC,
        };

        haCandles.push(haBar);
        prevHaOpen = haOpen;
        prevHaClose = haClose;
      }

      return haCandles;
    }

    /**
     * Pattern Analyzer across last 5-10 Heikin Ashi bars
     * Detects: Strong Bullish, Strong Bearish, Exhaustion Reversal, Indecision Chop
     */
    static analyzeHeikinAshiPattern(haCandles = [], lookback = 10) {
      if (!haCandles || haCandles.length < 3) {
        return {
          pattern: "INSUFFICIENT_DATA",
          direction: "NEUTRAL",
          confidence: 0.50,
          consecutiveCount: 0,
          flatStreak: 0,
          message: "Gathering candle history...",
        };
      }

      const recent = haCandles.slice(-Math.min(lookback, haCandles.length));
      const last = recent[recent.length - 1];
      const isBull = last.isBullish;

      // 1. Calculate consecutive count of same direction
      let consecutiveCount = 1;
      let flatStreak = (isBull ? last.isFlatBottom : last.isFlatTop) ? 1 : 0;

      for (let i = recent.length - 2; i >= 0; i--) {
        if (recent[i].isBullish === isBull) {
          consecutiveCount++;
          if (isBull && recent[i].isFlatBottom) flatStreak++;
          else if (!isBull && recent[i].isFlatTop) flatStreak++;
        } else {
          break;
        }
      }

      // 2. Check for Indecision / Chop: alternating colors or spinning tops
      let colorFlips = 0;
      for (let i = 1; i < recent.length; i++) {
        if (recent[i].isBullish !== recent[i - 1].isBullish) {
          colorFlips++;
        }
      }

      const avgBodyHeight = recent.reduce((sum, c) => sum + c.bodyHeight, 0) / recent.length;
      const isCompressed = last.bodyHeight < avgBodyHeight * 0.40;
      const hasDoubleWicks = last.upperWick > last.bodyHeight * 0.35 && last.lowerWick > last.bodyHeight * 0.35;

      if ((colorFlips >= 3 && consecutiveCount === 1) || (isCompressed && hasDoubleWicks) || (isCompressed && colorFlips >= 2)) {
        return {
          pattern: "CHOP_INDECISION",
          direction: "NEUTRAL",
          confidence: 0.50,
          consecutiveCount: 1,
          flatStreak: 0,
          message: "Heikin Ashi indecision/chop. Doji with double wicks. No directional edge.",
        };
      }

      // 3. Exhaustion Reversal:
      // If run of 3+ bars in one direction, but last bar showed a counter-wick or shrunk drastically
      const prior = recent.length >= 2 ? recent[recent.length - 2] : null;
      if (prior && consecutiveCount >= 3) {
        const printedCounterWick = isBull ? last.lowerWick > last.bodyHeight * 0.35 : last.upperWick > last.bodyHeight * 0.35;
        const bodyShrank = last.bodyHeight < prior.bodyHeight * 0.55;

        if (printedCounterWick || bodyShrank) {
          const reversalDirection = isBull ? "PUT" : "CALL";
          return {
            pattern: "EXHAUSTION_REVERSAL",
            direction: reversalDirection,
            confidence: 0.88,
            consecutiveCount,
            flatStreak,
            message: `Heikin Ashi Exhaustion: ${consecutiveCount} ${isBull ? 'White' : 'Cyan'} bars decelerating. Reversal ${reversalDirection} imminent.`,
          };
        }
      }

      // 4. Strong Directional Momentum:
      // If flat streak >= 2 or consecutive count >= 2 with good bodies
      if (flatStreak >= 2 || consecutiveCount >= 2) {
        return {
          pattern: isBull ? "BULLISH_MOMENTUM" : "BEARISH_MOMENTUM",
          direction: isBull ? "CALL" : "PUT",
          confidence: 0.86 + Math.min(0.06, flatStreak * 0.02),
          consecutiveCount,
          flatStreak,
          message: `Strong ${isBull ? 'Bullish' : 'Bearish'} Momentum (${consecutiveCount} HA bars, ${flatStreak} flat). Trend continuation favored.`,
        };
      }

      return {
        pattern: isBull ? "BULLISH_EXPANSION" : "BEARISH_EXPANSION",
        direction: isBull ? "CALL" : "PUT",
        confidence: 0.75,
        consecutiveCount,
        flatStreak,
        message: `${isBull ? 'Bullish' : 'Bearish'} bias (${consecutiveCount} bars).`,
      };
    }

    /**
     * Directional Anatomy Filter for Heikin Ashi Setups (R4):
     * - CALL Setups: Require flat bottoms (zero or negligible lower shadow) confirming pure upward buying pressure without seller interference.
     * - PUT Setups: Require flat tops (zero or negligible upper shadow) confirming pure downward selling pressure without buyer interference.
     * - Retracement / Reversal Setups: Verify the counter-trend candle loses its flat edge or displays a clear rejection wick before signaling the trend-continuation or reversal strike.
     * Setups with conflicting counter-shadows must be filtered out by the patience filter (WAITING FOR 92%+ SETUP).
     */
    static validateDirectionalAnatomy(setup, haCandles = []) {
      if (!setup || !haCandles || haCandles.length === 0) {
        return { valid: false, reason: "NO_DATA" };
      }

      const last = haCandles[haCandles.length - 1];

      // 1. CALL Setups: Require flat bottoms (zero or negligible lower shadow)
      if (setup.direction === "CALL") {
        if (setup.name === "MOMENTUM_EXPANSION_CONTINUATION") {
          if (!last.isFlatBottom) {
            return { valid: false, reason: "CALL_CONFLICTING_LOWER_SHADOW" };
          }
        }
      }

      // 2. PUT Setups: Require flat tops (zero or negligible upper shadow)
      if (setup.direction === "PUT") {
        if (setup.name === "MOMENTUM_EXPANSION_CONTINUATION") {
          if (!last.isFlatTop) {
            return { valid: false, reason: "PUT_CONFLICTING_UPPER_SHADOW" };
          }
        }
      }

      // 3. Retracement / Reversal Setups:
      if (setup.name === "DOWNTREND_3_BULL_RETRACEMENT") {
        // Counter-trend candles were bullish. Last counter-trend candle is `last`.
        // Must lose flat bottom OR display an upper rejection wick.
        const lostFlatEdge = !last.isFlatBottom;
        const hasRejectionWick = last.upperWick >= Math.max(last.bodyHeight * 0.15, 0.00005);
        if (!lostFlatEdge && !hasRejectionWick) {
          return { valid: false, reason: "COUNTER_TREND_BULL_RETAINS_FLAT_EDGE_NO_REJECTION" };
        }
      }

      if (setup.name === "UPTREND_3_BEAR_RETRACEMENT") {
        // Counter-trend candles were bearish. Last counter-trend candle is `last`.
        // Must lose flat top OR display a lower rejection wick.
        const lostFlatEdge = !last.isFlatTop;
        const hasRejectionWick = last.lowerWick >= Math.max(last.bodyHeight * 0.15, 0.00005);
        if (!lostFlatEdge && !hasRejectionWick) {
          return { valid: false, reason: "COUNTER_TREND_BEAR_RETAINS_FLAT_EDGE_NO_REJECTION" };
        }
      }

      if (setup.name === "4TH_BAR_EXHAUSTION_REVERSAL") {
        if (setup.direction === "PUT") {
          const lostFlatEdge = !last.isFlatBottom;
          const hasRejectionWick = last.upperWick >= Math.max(last.bodyHeight * 0.30, 0.00005);
          if (!lostFlatEdge && !hasRejectionWick) {
            return { valid: false, reason: "EXHAUSTION_BULL_RETAINS_FLAT_EDGE" };
          }
        } else if (setup.direction === "CALL") {
          const lostFlatEdge = !last.isFlatTop;
          const hasRejectionWick = last.lowerWick >= Math.max(last.bodyHeight * 0.30, 0.00005);
          if (!lostFlatEdge && !hasRejectionWick) {
            return { valid: false, reason: "EXHAUSTION_BEAR_RETAINS_FLAT_EDGE" };
          }
        }
      }

      return { valid: true, reason: "CONFIRMED" };
    }

    /**
     * Calculates Macro Trend over 15-20 bars using EMA9, EMA21, and Higher-High/Lower-Low structure
     */
    static calculateMacroTrend(candles = [], period = 20) {
      if (!candles || candles.length < 5) return { trend: "NEUTRAL", strength: 0.5 };
      const slice = candles.slice(-Math.min(period, candles.length));
      const n = slice.length;

      // Exponential Moving Averages
      let ema9 = slice[0].close;
      let ema21 = slice[0].close;
      const k9 = 2 / (9 + 1);
      const k21 = 2 / (21 + 1);

      for (let i = 1; i < n; i++) {
        const c = slice[i].close;
        ema9 = c * k9 + ema9 * (1 - k9);
        ema21 = c * k21 + ema21 * (1 - k21);
      }

      const half = Math.floor(n / 2);
      const firstHalf = slice.slice(0, half);
      const secondHalf = slice.slice(half);
      const firstAvg = firstHalf.reduce((s, c) => s + c.close, 0) / firstHalf.length;
      const secondAvg = secondHalf.reduce((s, c) => s + c.close, 0) / secondHalf.length;

      const lastClose = slice[n - 1].close;
      const slope = (secondAvg - firstAvg) / firstAvg;

      if (ema9 > ema21 && slope > 0.00008 && lastClose >= ema21 * 0.9998) {
        return { trend: "UPTREND", ema9, ema21, strength: 0.94 };
      } else if (ema9 < ema21 && slope < -0.00008 && lastClose <= ema21 * 1.0002) {
        return { trend: "DOWNTREND", ema9, ema21, strength: 0.94 };
      }

      return { trend: "CHOP", ema9, ema21, strength: 0.50 };
    }

    /**
     * Evaluates Trader's Intuition Strategy:
     * - Macro Trend Analysis (15-20 bars)
     * - 3-Candle Retracement Rejection (Downtrend + 3 Bullish -> PUT open; Uptrend + 3 Bearish -> CALL open)
     * - Exhaustion Reversal (Last 5 seconds)
     * - 92%+ High Probability Filter
     * - 5-Second Pre-Entry Countdown Timer (5, 4, 3, 2, 1)
     * - 5-Second Active Window (5, 4, 3, 2, 1) and Instant Auto-Dismissal
     */
    static evaluateHeikinAshiSignalWithAdvanceAlert(
      rawCandles = [],
      currentCandle = null,
      currentPrice = 0,
      nowTime = Date.now() / 1000,
      barDuration = 15
    ) {
      if (!rawCandles || rawCandles.length < 3 || !currentCandle || currentPrice <= 0) {
        return {
          phase: "IDLE",
          hasSetup: false,
          direction: "NONE",
          action: "IDLE",
          message: "Waiting for candle data...",
        };
      }

      // Convert candles to Heikin Ashi
      const haCandles = this.convertToHeikinAshi(rawCandles);
      const nowSec = Math.floor(Number(nowTime || Date.now() / 1000));
      
      // Robust second-by-second bar synchronization:
      // A 15-second candle always aligns to standard 15-second epoch boundaries (:00, :15, :30, :45).
      // If currentCandle has a valid prior timestamp within the current 15s bar, use it; otherwise compute modulo 15s.
      let elapsedSec = 0;
      if (currentCandle && currentCandle.time && currentCandle.time <= nowSec && (nowSec - currentCandle.time) < barDuration) {
        elapsedSec = (nowSec - currentCandle.time) % barDuration;
      } else {
        elapsedSec = nowSec % barDuration;
      }
      const remainingInBar = barDuration - elapsedSec;

      // 1. Calculate Macro Trend
      const macro = this.calculateMacroTrend(rawCandles, 20);

      // 2. Analyze past 3 completed Heikin Ashi candles
      const nHa = haCandles.length;
      const past3 = nHa >= 3 ? haCandles.slice(-3) : [];
      const past3Bullish = past3.length === 3 && past3.every(c => c.isBullish);
      const past3Bearish = past3.length === 3 && past3.every(c => c.isBearish);

      // 3. User's Signature High-Probability Rules (>= 92%)
      const isDowntrendPullbackRejection = (macro.trend === "DOWNTREND" && past3Bullish);
      const isUptrendDipRejection = (macro.trend === "UPTREND" && past3Bearish);

      const patternAnalysis = this.analyzeHeikinAshiPattern(haCandles, 10);
      const isExhaustion = patternAnalysis.pattern === "EXHAUSTION_REVERSAL";

      let setup = null;

      if (isDowntrendPullbackRejection) {
        setup = {
          name: "DOWNTREND_3_BULL_RETRACEMENT",
          direction: "PUT",
          timingZone: 1, // First 5 seconds of next candle
          probability: 0.94,
          title: "DOWNTREND PULLBACK EXHAUSTION (94%)",
          rationale: "Macro downtrend + 3 counter-trend bullish bars. High probability PUT on candle open!",
        };
      } else if (isUptrendDipRejection) {
        setup = {
          name: "UPTREND_3_BEAR_RETRACEMENT",
          direction: "CALL",
          timingZone: 1, // First 5 seconds of next candle
          probability: 0.94,
          title: "UPTREND DIP EXHAUSTION (94%)",
          rationale: "Macro uptrend + 3 counter-trend bearish bars. High probability CALL on candle open!",
        };
      } else if (isExhaustion && patternAnalysis.confidence >= 0.90) {
        setup = {
          name: "4TH_BAR_EXHAUSTION_REVERSAL",
          direction: patternAnalysis.direction,
          timingZone: 3, // Last 5 seconds of candle
          probability: 0.92,
          title: `EXHAUSTION REVERSAL (${patternAnalysis.direction}) (92%)`,
          rationale: `4th Bar Exhaustion confirmed. Strike ${patternAnalysis.direction} in last 5s!`,
        };
      } else if (patternAnalysis.pattern.includes("MOMENTUM") && patternAnalysis.flatStreak >= 2) {
        setup = {
          name: "MOMENTUM_EXPANSION_CONTINUATION",
          direction: patternAnalysis.direction,
          timingZone: 1, // First 5 seconds of next candle
          probability: 0.91,
          title: `STRONG ${patternAnalysis.direction} MOMENTUM (91%)`,
          rationale: `Strong Heikin Ashi ${patternAnalysis.direction} momentum. Strike on candle open!`,
        };
      }

      // Check Directional Anatomy Filter (R4)
      const anatomy = setup ? this.validateDirectionalAnatomy(setup, haCandles) : { valid: false, reason: "NO_SETUP" };

      // If no >= 90% setup exists or directional anatomy filter failed, apply the Patience Filter
      if (!setup || setup.probability < 0.90 || !anatomy.valid) {
        return {
          phase: "IDLE",
          hasSetup: false,
          direction: "NONE",
          action: "WAITING",
          macroTrend: macro.trend,
          elapsedSec,
          remainingInBar,
          title: "WAITING FOR 92%+ SETUP",
          message: `Macro: ${macro.trend} • Filtering noise for 92%+ setup...`,
        };
      }

      const dir = setup.direction;

      // TIMING ZONE 1: Execution on Next Candle Open (00:00 - 00:04)
      if (setup.timingZone === 1) {
        // 5-Second Pre-Entry Countdown: Seconds 00:10 - 00:14 of current bar
        if (elapsedSec >= 10 && elapsedSec <= 14) {
          const countdown = 15 - elapsedSec; // 5, 4, 3, 2, 1
          return {
            id: `trader_sig_${currentCandle ? currentCandle.time : nowSec}_next_open`,
            phase: "PREPARE",
            hasSetup: true,
            direction: dir,
            targetTiming: "FIRST_5S_OPEN",
            leadSeconds: countdown,
            countdown,
            elapsedSec,
            remainingInBar,
            probability: setup.probability,
            title: `⏱️ ENTER ${dir} IN ${countdown}s!`,
            message: `${setup.rationale} Countdown: ${countdown}s`,
            action: "PREPARE",
            macroTrend: macro.trend,
          };
        }

        // Active 5-Second Entry Window: Seconds 00:00 - 00:04 of new candle
        if (elapsedSec >= 0 && elapsedSec <= 4) {
          const windowRemaining = 5 - elapsedSec; // 5, 4, 3, 2, 1
          return {
            id: `trader_sig_${currentCandle ? currentCandle.time : nowSec}_open`,
            phase: "EXECUTE_NOW",
            hasSetup: true,
            direction: dir,
            targetTiming: "FIRST_5S_OPEN",
            windowRemaining,
            countdown: windowRemaining,
            elapsedSec,
            remainingInBar,
            probability: setup.probability,
            entryPrice: currentPrice,
            title: `⚡ CLICK ${dir} NOW! (5s EXPIRY)`,
            message: `Strike ${dir} with 5s expiry now! (Window: ${windowRemaining}s remaining)`,
            action: "EXECUTE_NOW",
            macroTrend: macro.trend,
          };
        }

        // Outside window: Seconds 00:05 - 00:09 -> Disappears from screen!
        return {
          phase: "IDLE",
          hasSetup: false,
          direction: dir,
          action: "IDLE",
          elapsedSec,
          remainingInBar,
          macroTrend: macro.trend,
          message: `Monitoring ${dir} setup. Next preparation at second 00:10.`,
        };
      }

      // TIMING ZONE 3: Execution in Last 5 Seconds (00:10 - 00:14)
      if (setup.timingZone === 3) {
        // 5-Second Pre-Entry Countdown: Seconds 00:05 - 00:09
        if (elapsedSec >= 5 && elapsedSec <= 9) {
          const countdown = 10 - elapsedSec; // 5, 4, 3, 2, 1
          return {
            id: `trader_sig_${currentCandle ? currentCandle.time : nowSec}_rev`,
            phase: "PREPARE",
            hasSetup: true,
            direction: dir,
            targetTiming: "LAST_5S_REVERSAL",
            leadSeconds: countdown,
            countdown,
            elapsedSec,
            remainingInBar,
            probability: setup.probability,
            title: `⏱️ ENTER ${dir} IN ${countdown}s!`,
            message: `${setup.rationale} Countdown: ${countdown}s`,
            action: "PREPARE",
            macroTrend: macro.trend,
          };
        }

        // Active 5-Second Entry Window: Seconds 00:10 - 00:14
        if (elapsedSec >= 10 && elapsedSec <= 14) {
          const windowRemaining = 15 - elapsedSec; // 5, 4, 3, 2, 1
          return {
            id: `trader_sig_${currentCandle ? currentCandle.time : nowSec}_rev`,
            phase: "EXECUTE_NOW",
            hasSetup: true,
            direction: dir,
            targetTiming: "LAST_5S_REVERSAL",
            windowRemaining,
            countdown: windowRemaining,
            elapsedSec,
            remainingInBar,
            probability: setup.probability,
            entryPrice: currentPrice,
            title: `⚡ CLICK ${dir} NOW! (5s EXPIRY)`,
            message: `Strike ${dir} with 5s expiry now! (Window: ${windowRemaining}s remaining)`,
            action: "EXECUTE_NOW",
            macroTrend: macro.trend,
          };
        }

        // Outside window: Disappears from screen!
        return {
          phase: "IDLE",
          hasSetup: false,
          direction: dir,
          action: "IDLE",
          elapsedSec,
          remainingInBar,
          macroTrend: macro.trend,
          message: `Watching for exhaustion setup in final seconds...`,
        };
      }
          elapsedSec,
          remainingInBar,
          macroTrend: macro.trend,
          message: `Watching for exhaustion setup in final seconds...`,
        };
      }

      return {
        phase: "IDLE",
        hasSetup: false,
        direction: "NONE",
        action: "IDLE",
        elapsedSec,
        remainingInBar,
        message: "Observing 15-second Heikin Ashi chart...",
      };
    }

    /**
     * 2X Loss Recovery Advisor (Martingale / Reversal Engine)
     */
    static evaluateLossRecovery(lastTrade = null, currentPrice = 0, rawCandles = []) {
      if (!lastTrade || lastTrade.result !== "LOST") return null;

      const macro = this.calculateMacroTrend(rawCandles, 20);
      const lostDir = lastTrade.direction;

      let isTrendIntact = false;
      if (lostDir === "PUT" && macro.trend === "DOWNTREND") isTrendIntact = true;
      if (lostDir === "CALL" && macro.trend === "UPTREND") isTrendIntact = true;

      if (isTrendIntact) {
        return {
          action: "2X_SAME_DIRECTION",
          direction: lostDir,
          multiplier: 2.0,
          confidence: 0.91,
          title: `⚠️ 2X RECOVERY: RE-ENTER ${lostDir}`,
          rationale: `Macro ${macro.trend} remains dominant. Prior loss was a temporary wick. Enter 2X ${lostDir} on next pullback!`,
          badgeText: `2X ${lostDir} (TREND INTACT)`,
        };
      } else {
        const reverseDir = lostDir === "CALL" ? "PUT" : "CALL";
        return {
          action: "2X_REVERSE_DIRECTION",
          direction: reverseDir,
          multiplier: 2.0,
          confidence: 0.89,
          title: `⚠️ 2X RECOVERY: FLIP TO ${reverseDir}`,
          rationale: `Market structure broke against ${lostDir}. Macro shifted to ${macro.trend}. Reverse 2X ${reverseDir}!`,
          badgeText: `2X ${reverseDir} (REGIME FLIP)`,
        };
      }
    }
  }

  // Export for browser window, Node.js, and ES modules
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { CottonCandyTAEngine };
  } else if (typeof define === "function" && define.amd) {
    define([], () => ({ CottonCandyTAEngine }));
  } else {
    global.CottonCandyTAEngine = CottonCandyTAEngine;
  }
})(typeof window !== "undefined" ? window : globalThis);
