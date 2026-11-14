/**
 * Cotton Candy TA Algorithmic Engine (ta_engine.ts)
 * 
 * Strict Zero-Lagging-Indicator Philosophy:
 * - Absolutely NO RSI, MACD, Bollinger Bands, or Moving Averages.
 * - Neutral Palette: White (Accumulation / Up) and Blue (Distribution / Down).
 * - Exact Anchor Levels: Front-Side Greedy Body, Extreme Wick, Backside Hold.
 * - Binary Tested vs. Untested State Machine (Zero Proximity Tolerance).
 * - Multi-Timeframe Nested Confluence (Combo Levels).
 * - Execution Assistance: 3-Second Cooldown & Lifeline Direction Reversals.
 */

export interface Candle {
  time: number;          // Epoch timestamp in seconds or milliseconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  
  // Computed anatomy
  bodyTop: number;       // Math.max(open, close)
  bodyBottom: number;    // Math.min(open, close)
  bodyHeight: number;    // Math.abs(close - open)
  upperWick: number;     // high - bodyTop
  lowerWick: number;     // bodyBottom - low
  isAccumulation: boolean; // close >= open (White)
  isDistribution: boolean; // close < open (Blue)
}

export type LevelType = 
  | "SUPPORT_HOLD" 
  | "RESISTANCE_HOLD" 
  | "TOP_BREAK" 
  | "BOTTOM_BREAK" 
  | "COMBO_LEVEL";

export type LevelStatus = 
  | "UNTESTED" 
  | "1ST_TEST" 
  | "WEAKENED_2ND" 
  | "WEAKENED_3RD" 
  | "BREAK_RISK" 
  | "HARD_CLOSE_BROKEN"
  | "DEEP_DIVE_HELD";

export interface HoldLevel {
  id: string;
  type: "SUPPORT_HOLD" | "RESISTANCE_HOLD";
  timeframe: string;
  originIndex: number;
  originTime: number;
  
  // Price boundaries
  price: number;              // Primary price anchor
  frontSideGreedy: number;    // BodyTop for support, BodyBottom for resistance
  frontSideWick: number;      // Low for support, High for resistance
  backsideHold: number;       // Initial candle of consecutive sequence
  
  // State machine
  isTested: boolean;          // Binary state
  testsCount: number;
  deepDivesCount: number;
  status: LevelStatus;
  bounceProbability: number;  // Untested > 80% (0.82-0.85), 1st test ~0.55, 2nd/3rd < 0.25
  breakProbability: number;   // 2nd/3rd test > 75%
  
  brokenTime?: number;
  lastTestTime?: number;
}

export interface BreakLevel {
  id: string;
  type: "TOP_BREAK" | "BOTTOM_BREAK";
  timeframe: string;
  candleIndex: number;
  time: number;
  price: number;
  isTested: boolean;
  testsCount: number;
  status: LevelStatus;
  direction: "BULLISH_EXPANSION" | "BEARISH_EXPANSION";
}

export interface ComboLevel {
  id: string;
  type: "COMBO_LEVEL";
  topTimeframe: string;
  bottomTimeframe: string;
  confluenceScore: number;     // Number of nested timeframe alignments (e.g. 2 to 5)
  top: number;                 // IntersectionTop = Math.min(top_5m, top_1m)
  bottom: number;              // IntersectionBottom = Math.max(bot_5m, bot_1m)
  midPrice: number;            // (top + bottom) / 2
  direction: "SUPPORT_COMBO" | "RESISTANCE_COMBO";
  isTested: boolean;
  status: LevelStatus;
  bounceProbability: number;
}

export interface SignalAlert {
  id: string;
  timestamp: number;
  type: "CALL" | "PUT";
  targetPrice: number;
  levelId: string;
  levelType: LevelType;
  expirySeconds: number;       // e.g. 60
  probability: number;         // e.g. 0.82 or 0.84
  badgeText: string;           // e.g. "[CALL / 60s EXPIRY / P: 82%]"
  reason: string;
}

export interface ExecutionEvent {
  levelId: string;
  levelPrice: number;
  interactionType: "TOUCH" | "DEEP_DIVE" | "HARD_CLOSE";
  timestamp: number;
  cooldownRemainingSeconds: number; // 3.0 down to 0.0
  isCooldownActive: boolean;
  lifelineReversalAlert: boolean;   // true if breached during 3-second cooldown
  lifelineDirection?: "CALL" | "PUT";
}

export class CottonCandyTAEngine {
  /**
   * Parse raw candle or tick record into anatomy-augmented Candle object
   */
  public static createCandle(
    time: number,
    open: number,
    high: number,
    low: number,
    close: number,
    volume: number = 0
  ): Candle {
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
  public static findSwingPivots(candles: Candle[], lookback: number = 2): {
    highs: { index: number; candle: Candle }[];
    lows: { index: number; candle: Candle }[];
  } {
    const highs: { index: number; candle: Candle }[] = [];
    const lows: { index: number; candle: Candle }[] = [];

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
   * - Backside Hold Ray: Placed on body/wick of the initial candle in an uninterrupted sequence of >= 2 Blue candles.
   * 
   * Resistance Hold Level:
   * - Highest Accumulation (White) candle at a swing peak (swing high).
   * - Front-Side Greedy Ray: Placed strictly at BodyBottom (optimal entry).
   * - Front-Side Wick Ray: Placed at High (outer protective boundary).
   * - Backside Hold Ray: Placed on body/wick of initial candle in an uninterrupted sequence of >= 2 White candles.
   */
  public static detectHoldLevels(candles: Candle[], timeframe: string = "1m"): HoldLevel[] {
    if (!candles || candles.length < 5) return [];
    const levels: HoldLevel[] = [];
    const pivots = this.findSwingPivots(candles, 2);

    // 1. Support Hold Levels from Swing Lows
    pivots.lows.forEach((pivot) => {
      const startIdx = Math.max(0, pivot.index - 3);
      const windowCandles = candles.slice(startIdx, pivot.index + 3);

      // Locate lowest Distribution (Blue) candle
      const blueCandles = windowCandles.filter((c) => c.isDistribution);
      const originCandle =
        blueCandles.length > 0
          ? blueCandles.reduce((min, c) => (c.bodyBottom < min.bodyBottom ? c : min), blueCandles[0])
          : pivot.candle;

      // Front-Side Greedy Ray: strictly BodyTop (optimal long entry)
      const frontSideGreedy = originCandle.bodyTop;
      // Front-Side Wick Ray: Low (outer protective boundary)
      const frontSideWick = originCandle.low;

      // Backside Hold: initial candle of consecutive >= 2 Blue candles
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

      // Locate highest Accumulation (White) candle
      const whiteCandles = windowCandles.filter((c) => c.isAccumulation);
      const originCandle =
        whiteCandles.length > 0
          ? whiteCandles.reduce((max, c) => (c.bodyTop > max.bodyTop ? c : max), whiteCandles[0])
          : pivot.candle;

      // Front-Side Greedy Ray: strictly BodyBottom (optimal short entry)
      const frontSideGreedy = originCandle.bodyBottom;
      // Front-Side Wick Ray: High (outer protective boundary)
      const frontSideWick = originCandle.high;

      // Backside Hold: initial candle of consecutive >= 2 White candles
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

    // 3. Process Tested vs. Untested state transitions across forward candles
    this.evaluateHoldInteractions(levels, candles);

    return levels;
  }

  /**
   * Detect Break Levels (Expansion Triggers):
   * - Top Break Level: Highest wick of FIRST candle in sequence of >= 2 Distribution (Blue) candles at peak.
   * - Bottom Break Level: Lowest wick of FIRST candle in sequence of >= 2 Accumulation (White) candles at valley.
   */
  public static detectBreakLevels(candles: Candle[], timeframe: string = "1m"): BreakLevel[] {
    if (!candles || candles.length < 5) return [];
    const breakLevels: BreakLevel[] = [];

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
   * 
   * State Machine:
   * - Untested: Bounce probability > 80% (0.85). Solid bold rays.
   * - 1st Test: Liquidity absorbed. Dashed line. Bounce probability ~55%.
   * - 2nd/3rd Test: Structural integrity degraded. Break probability > 75%.
   *   Trigger "BREAK RISK" alert and suppress counter-trend signals.
   * - Hard Close: Body closes past extreme wick. Level is broken.
   * - Deep Dive: Wick pierces level, but body closes inside. Level holds.
   */
  public static evaluateHoldInteractions(levels: HoldLevel[], candles: Candle[]): void {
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
   * Recursively evaluate nested bodies across timeframes (e.g., 5m down to 1m down to 30s/15s/5s).
   * 
   * Calculate price intersection:
   *   IntersectionTop = Math.min(Level_Higher.top, Level_Lower.top)
   *   IntersectionBottom = Math.max(Level_Higher.bottom, Level_Lower.bottom)
   * 
   * When IntersectionTop >= IntersectionBottom, highlight zone as a COMBO LEVEL with purple glow.
   */
  public static detectComboLevels(
    higherTFLevels: HoldLevel[],
    lowerTFLevels: HoldLevel[],
    higherTFName: string = "5m",
    lowerTFName: string = "1m"
  ): ComboLevel[] {
    const combos: ComboLevel[] = [];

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
   * 
   * 1. CALL (Up) Suggestion:
   * - Price drops into Untested Support Combo Level or Front-Side Greedy line and prints rejection wick.
   * - Returns [CALL / 60s EXPIRY / P: 82%]
   * 
   * 2. PUT (Down) Suggestion:
   * - Price rises into Untested Resistance Combo Level or Front-Side Greedy line and prints an upper wick.
   * - Returns [PUT / 60s EXPIRY / P: 84%]
   */
  public static generateSignals(
    currentCandle: Candle,
    holdLevels: HoldLevel[],
    comboLevels: ComboLevel[],
    expirySeconds: number = 60
  ): SignalAlert[] {
    const signals: SignalAlert[] = [];
    if (!currentCandle) return signals;

    // Check Support Combos first (highest probability)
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
   * Tracks active trade delay countdowns (3-second buffer) and checks for Lifeline Reversals
   */
  public static evaluateExecutionDelay(
    activeEvent: ExecutionEvent | null,
    currentPrice: number,
    elapsedSeconds: number,
    holdLevel: HoldLevel
  ): ExecutionEvent | null {
    if (!activeEvent) return null;

    const remaining = Math.max(0, 3.0 - elapsedSeconds);
    const updated: ExecutionEvent = {
      ...activeEvent,
      cooldownRemainingSeconds: remaining,
      isCooldownActive: remaining > 0,
    };

    if (remaining > 0 && !activeEvent.lifelineReversalAlert) {
      if (holdLevel.type === "SUPPORT_HOLD") {
        if (currentPrice < holdLevel.frontSideWick) {
          updated.lifelineReversalAlert = true;
          updated.lifelineDirection = "PUT";
          updated.interactionType = "HARD_CLOSE";
        }
      } else if (holdLevel.type === "RESISTANCE_HOLD") {
        if (currentPrice > holdLevel.frontSideWick) {
          updated.lifelineReversalAlert = true;
          updated.lifelineDirection = "CALL";
          updated.interactionType = "HARD_CLOSE";
        }
      }
    }

    return updated;
  }

  /**
   * Helper to parse string expiry ("15s", "30s", "1m", "5m") to seconds
   */
  public static parseExpiryToSeconds(expiryStr: string, defaultSec: number = 15): number {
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
   * Chart Architecture Trade Decision & Expiry Advisory Engine
   */
  public static generateTradeGuidance(
    currentCandle: Candle | null,
    currentPrice: number,
    holdLevels: HoldLevel[] = [],
    comboLevels: ComboLevel[] = [],
    breakLevels: BreakLevel[] = [],
    ladderStatus: any = null,
    preferredExpiry: string = "AUTO"
  ) {
    const guidance: any = {
      hasSetup: false,
      direction: "NONE",
      action: "IDLE",
      recommendedExpiry: "15s",
      expirySeconds: 15,
      probability: 0.50,
      levelType: "NONE",
      levelPrice: 0,
      timeframe: "1m",
      title: "ANALYZING STRUCTURE",
      guidanceText: "Scanning chart architecture for high-probability origin hold setups...",
      badgeText: "[NO TRADE / SCANNING]",
      cooldownRemaining: 0,
      isCooldownActive: false,
      nearestResistance: null,
      nearestSupport: null,
    };

    if (!currentPrice || currentPrice <= 0) return guidance;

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

      const touchedGreedy =
        (isResistance && currentPrice >= lvl.frontSideGreedy && currentPrice <= lvl.frontSideWick * 1.0005) ||
        (isSupport && currentPrice <= lvl.frontSideGreedy && currentPrice >= lvl.frontSideWick * 0.9995);

      const closeProximity = Math.abs(currentPrice - lvl.frontSideGreedy) / currentPrice < 0.00015;

      if (touchedGreedy || closeProximity) {
        guidance.hasSetup = true;
        guidance.levelPrice = lvl.frontSideGreedy;
        guidance.timeframe = lvl.timeframe || "1m";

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

    // 3. Check De-laddered Breakouts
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

    // 4. Find nearest levels for preparatory guidance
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
   * Clean Focus Mode: Level Clustering & Decluttering
   */
  public static filterFocusLevels(
    holdLevels: HoldLevel[] = [],
    currentPrice: number = 0,
    maxAbove: number = 3,
    maxBelow: number = 3,
    clusterDelta: number = 0.0003
  ): HoldLevel[] {
    if (!holdLevels || holdLevels.length === 0) return [];
    const valid = holdLevels.filter((h) => h.status !== "HARD_CLOSE_BROKEN");
    if (currentPrice <= 0) return valid.slice(0, 6);

    const above = valid.filter((h) => h.frontSideGreedy >= currentPrice);
    const below = valid.filter((h) => h.frontSideGreedy < currentPrice);

    above.sort((a, b) => a.frontSideGreedy - b.frontSideGreedy);
    below.sort((a, b) => b.frontSideGreedy - a.frontSideGreedy);

    const clusterList = (list: HoldLevel[]) => {
      const clustered: HoldLevel[] = [];
      for (const item of list) {
        const exists = clustered.some(
          (c) => Math.abs(c.frontSideGreedy - item.frontSideGreedy) / currentPrice < clusterDelta
        );
        if (!exists) {
          (item as any).targetExpiry = item.timeframe === "5m" ? "30s" : "15s";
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
   * Consolidate overlapping Combo Level zones
   */
  public static consolidateComboZones(
    comboLevels: ComboLevel[] = [],
    clusterDelta: number = 0.0004
  ): ComboLevel[] {
    if (!comboLevels || comboLevels.length === 0) return [];
    const consolidated: ComboLevel[] = [];

    comboLevels.forEach((combo) => {
      const match = consolidated.find(
        (c) =>
          c.direction === combo.direction &&
          Math.abs(c.midPrice - combo.midPrice) / Math.max(c.midPrice, 0.0001) < clusterDelta
      );

      if (match) {
        match.top = Math.max(match.top, combo.top);
        match.bottom = Math.min(match.bottom, combo.bottom);
        match.midPrice = (match.top + match.bottom) / 2;
        match.confluenceScore = Math.max(match.confluenceScore, combo.confluenceScore);
      } else {
        consolidated.push({ ...combo });
      }
    });

    return consolidated;
  }

  /**
   * Laddering & De-laddering Engine
   */
  public static evaluateLadders(holdLevels: HoldLevel[], currentPrice: number) {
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
}
