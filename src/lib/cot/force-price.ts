import type { SeriesPoint } from "./types.ts";

/**
 * Kevin Araujo's "Force of Price" read, as far as it is stated in public
 * material (whiteoakfx.com/level-three, the Araujo Report, and his CFTC posts).
 *
 * Two layers:
 *
 * 1. **Trend / Force / Momentum** — every timeframe is described as a trend
 *    plus a temporary force plus momentum. His report prints them as "Mn Temp
 *    force is down / Trend up" and "Wk Trend is Down / Moderate force is down /
 *    Momentum is down". This module derives the same three words from price.
 * 2. **Market sequence** — institutions accumulate, expand price, take profit,
 *    distribute, then re-accumulate. The stage is read from where institutional
 *    positioning sits and what price is doing, never from positioning alone.
 *
 * None of this is a signal. In his words the read is context and price still
 * has to confirm: "we need a weekly uptrend to form to enter long otherwise we
 * wait".
 */

export type TrendDirection = "up" | "down" | "range";
export type ForceDirection = "up" | "down" | "paused" | "flat";
export type MomentumDirection = "rising" | "falling" | "paused";

export type Candle = { date: string; open: number; high: number; low: number; close: number };

export type TimeframeForce = {
  timeframe: "monthly" | "weekly";
  trend: TrendDirection;
  /** His "temporary force": the push inside the trend. */
  tempForce: ForceDirection;
  momentum: MomentumDirection;
  momentumPercent: number;
  lastSwingHigh: number | null;
  lastSwingLow: number | null;
  summary: string;
};

export type MarketSequenceStage =
  | "accumulation"
  | "expansion"
  | "profit-taking"
  | "distribution"
  | "re-accumulation"
  | "range";

export type MarketSequence = {
  stage: MarketSequenceStage;
  label: string;
  detail: string;
};

const SWING_WINDOW = 2;
const MOMENTUM_WINDOW = 12;
const MOMENTUM_FLAT_PERCENT = 0.75;

/** Group candles into calendar periods, newest last. */
export function toMonthly(candles: Candle[]): Candle[] {
  const buckets = new Map<string, Candle>();
  for (const candle of [...candles].sort((left, right) => left.date.localeCompare(right.date))) {
    const key = candle.date.slice(0, 7);
    const existing = buckets.get(key);
    buckets.set(key, existing
      ? {
        date: `${key}-01`,
        open: existing.open,
        high: Math.max(existing.high, candle.high),
        low: Math.min(existing.low, candle.low),
        close: candle.close,
      }
      : { date: `${key}-01`, open: candle.open, high: candle.high, low: candle.low, close: candle.close });
  }
  return [...buckets.values()];
}

/** Last confirmed swing high and low (two candles either side). */
export function lastSwings(candles: Candle[]): { high: number | null; low: number | null } {
  let high: number | null = null;
  let low: number | null = null;
  for (let index = SWING_WINDOW; index < candles.length - SWING_WINDOW; index += 1) {
    const candle = candles[index]!;
    let isHigh = true;
    let isLow = true;
    for (let offset = 1; offset <= SWING_WINDOW; offset += 1) {
      const before = candles[index - offset]!;
      const after = candles[index + offset]!;
      if (candle.high < before.high || candle.high < after.high) isHigh = false;
      if (candle.low > before.low || candle.low > after.low) isLow = false;
    }
    if (isHigh) high = candle.high;
    if (isLow) low = candle.low;
  }
  return { high, low };
}

/**
 * His institutional trend: the last confirmed swing high and low. A close
 * beyond the last swing high is an up trend, beyond the last swing low is a
 * down trend, otherwise price is still inside the structure.
 */
export function trendOf(candles: Candle[]): { trend: TrendDirection; lastSwingHigh: number | null; lastSwingLow: number | null } {
  const swings = lastSwings(candles);
  const last = candles.at(-1);
  if (!last) return { trend: "range", ...swings };
  if (swings.high !== null && last.close > swings.high) return { trend: "up", ...swings };
  if (swings.low !== null && last.close < swings.low) return { trend: "down", ...swings };
  return { trend: "range", ...swings };
}

/**
 * Momentum compares the latest half of the window with the half before it, the
 * same "has it paused or is it still pushing" question his report answers.
 */
export function momentumOf(candles: Candle[]): { momentum: MomentumDirection; percent: number } {
  const recent = candles.slice(-MOMENTUM_WINDOW);
  if (recent.length < 4) return { momentum: "paused", percent: 0 };
  const half = Math.floor(recent.length / 2);
  const older = recent.slice(0, half);
  const newer = recent.slice(half);
  const olderAverage = older.reduce((sum, candle) => sum + candle.close, 0) / older.length;
  const newerAverage = newer.reduce((sum, candle) => sum + candle.close, 0) / newer.length;
  if (!(olderAverage > 0)) return { momentum: "paused", percent: 0 };
  const percent = ((newerAverage / olderAverage) - 1) * 100;
  if (Math.abs(percent) < MOMENTUM_FLAT_PERCENT) return { momentum: "paused", percent };
  return { momentum: percent > 0 ? "rising" : "falling", percent };
}

/** Trend and momentum together give his temporary force. */
export function forceOf(trend: TrendDirection, momentum: MomentumDirection): ForceDirection {
  if (momentum === "paused") return "flat";
  if (trend === "range") return "paused";
  if (trend === "up") return momentum === "rising" ? "up" : "paused";
  return momentum === "falling" ? "down" : "paused";
}

export function readTimeframeForce(candles: Candle[], timeframe: "monthly" | "weekly"): TimeframeForce {
  const { trend, lastSwingHigh, lastSwingLow } = trendOf(candles);
  const { momentum, percent } = momentumOf(candles);
  const tempForce = forceOf(trend, momentum);
  return {
    timeframe,
    trend,
    tempForce,
    momentum,
    momentumPercent: percent,
    lastSwingHigh,
    lastSwingLow,
    summary: `${timeframe === "monthly" ? "Mn" : "Wk"} Trend ${trend} / Temp force ${tempForce} / Momentum ${momentum}`,
  };
}

export type ForceOfPriceRead = {
  monthly: TimeframeForce;
  weekly: TimeframeForce;
  aligned: boolean;
  headline: string;
  detail: string;
};

/**
 * The two timeframes he prints for every market. They agreeing is the closest
 * this app gets to "the force of price is with you"; they disagreeing is the
 * "paused" state where his report says to wait.
 */
export function readForceOfPrice(candles: Candle[]): ForceOfPriceRead | null {
  if (candles.length < 8) return null;
  const monthly = readTimeframeForce(toMonthly(candles), "monthly");
  const weekly = readTimeframeForce(candles, "weekly");
  const aligned = monthly.trend === weekly.trend && monthly.trend !== "range" && weekly.tempForce !== "flat";
  const headline = aligned
    ? `Monthly and weekly trend both ${monthly.trend}`
    : monthly.trend !== weekly.trend
      ? `Monthly trend ${monthly.trend} against weekly trend ${weekly.trend}`
      : `Trend ${weekly.trend} but the force is ${weekly.tempForce}`;
  const detail = aligned
    ? `${monthly.summary}. ${weekly.summary}. The higher and intermediate timeframes agree; his read still waits for price to clear the next supply or demand area before entry.`
    : `${monthly.summary}. ${weekly.summary}. The timeframes disagree or momentum has paused, which is the "wait" state in his report: no entry until price settles the conflict.`;
  return { monthly, weekly, aligned, headline, detail };
}

export type SequenceInput = {
  /** Point-in-time percentile of the institutional net position, 0-100. */
  percentile: number;
  /** Change in the institutional net position since the previous report. */
  netChange: number;
  /** Net position one report earlier, used when the change is not supplied. */
  previousNet?: number;
  /** Net position now. */
  currentNet?: number;
  lastClose: number;
  /** Highest close of the recent window. */
  recentHigh: number;
  /** Lowest close of the recent window. */
  recentLow: number;
};

const SEQUENCE_LABELS: Record<MarketSequenceStage, string> = {
  accumulation: "Accumulation",
  expansion: "Price expansion",
  "profit-taking": "Profit taking",
  distribution: "Distribution",
  "re-accumulation": "Re-accumulation",
  range: "Range — no sequence edge",
};

/**
 * His institutional cycle: accumulation → price expansion → profit taking →
 * distribution → re-accumulation. Position at the top of its range with net
 * falling is profit taking (his gold read), position high with price unable to
 * hold the high is distribution, and net rebuilding after a fall is
 * re-accumulation.
 */
export function readMarketSequence(input: SequenceInput): MarketSequence {
  const { percentile, lastClose, recentHigh, recentLow } = input;
  const netChange = Number.isFinite(input.netChange) && input.netChange !== 0
    ? input.netChange
    : input.currentNet !== undefined && input.previousNet !== undefined
      ? input.currentNet - input.previousNet
      : 0;
  const range = Math.max(recentHigh - recentLow, Number.EPSILON);
  const positionInRange = Math.min(1, Math.max(0, (lastClose - recentLow) / range));
  const nearHigh = positionInRange >= 0.8;
  const nearLow = positionInRange <= 0.2;

  let stage: MarketSequenceStage = "range";
  if (percentile >= 65 && netChange < 0 && nearHigh) stage = "profit-taking";
  else if (percentile >= 65 && netChange < 0) stage = "distribution";
  else if (percentile >= 65 && netChange > 0 && nearHigh) stage = "expansion";
  else if (percentile >= 65 && netChange > 0) stage = "accumulation";
  else if (percentile <= 35 && netChange > 0) stage = "accumulation";
  else if (percentile <= 35 && netChange < 0 && nearLow) stage = "distribution";
  else if (percentile <= 35) stage = "re-accumulation";

  const detail = {
    accumulation: "Institutions are near the low end of their range and still adding. His read is a story forming, not a trade: wait for expansion through the level that caps the base.",
    expansion: "The book is high and still growing while price pushes the top of its range. This is the part of the sequence his reports call the move; the exit story comes from the book turning.",
    "profit-taking": "The book is high but shrinking while price holds near its high — his gold read. Treat it as profit taking that may become the fuel for the next move, and wait for price to confirm.",
    distribution: "The book is turning while price is no longer holding its high. His read is distribution: the positioning story and the chart now agree against the old trend.",
    "re-accumulation": "The book is low and rebuilding. Re-accumulation is the stage his method looks for before the next expansion; nothing is confirmed until price leaves the base.",
    range: "Neither the book nor price is at a useful edge. His instruction for this state is explicit: sometimes the best trade is waiting.",
  }[stage];

  return { stage, label: SEQUENCE_LABELS[stage], detail };
}

/**
 * The plain-language confirmation his material asks for, instead of BOS/CHOCH.
 * "A weekly uptrend has to form" before a long, and "weekly supply has to be
 * removed" before the momentum can continue.
 */
export function describePriceConfirmation(candles: Candle[] | null): string {
  if (!candles || candles.length < 8) return "Weekly price history is unavailable, so the weekly structure cannot be read.";
  const weekly = readTimeframeForce(candles, "weekly");
  const monthly = readTimeframeForce(toMonthly(candles), "monthly");
  if (weekly.trend === "up" && (weekly.momentum === "rising" || weekly.tempForce === "up")) {
    return "A weekly uptrend has formed and the force is with it. Longs are confirmed by price; the entry level still comes from supply and demand.";
  }
  if (weekly.trend === "up") {
    return "The weekly trend is up but momentum has paused, which is the pullback he calls a place to watch supply being removed before the next leg.";
  }
  if (weekly.trend === "down") {
    return "The weekly trend is down, so the long side has no confirmation and weekly supply is still in control.";
  }
  if (monthly.trend === "range" && weekly.tempForce === "flat") {
    return "No weekly trend has formed yet — in his words, we wait until one does.";
  }
  return "Price is inside its weekly structure: no weekly trend has formed and no weekly supply has been removed, so there is nothing to confirm yet.";
}

export function readInstrumentForce(
  series: SeriesPoint[],
  candles: Candle[] | null,
  percentile: number | null,
): { force: ForceOfPriceRead | null; sequence: MarketSequence | null } {
  const force = candles ? readForceOfPrice(candles) : null;
  const last = series.at(-1);
  const previous = series.at(-2);
  if (!last || !previous || !candles || candles.length < 2 || percentile === null) {
    return { force, sequence: null };
  }
  const window = candles.slice(-26);
  const sequence = readMarketSequence({
    percentile,
    netChange: last.n - previous.n,
    lastClose: window.at(-1)!.close,
    recentHigh: Math.max(...window.map((candle) => candle.close)),
    recentLow: Math.min(...window.map((candle) => candle.close)),
  });
  return { force, sequence };
}
