import type { InstrumentReport } from "./types";

export const DOLLAR_COMPLEX_CODES = [
  "098662",
  "099741",
  "096742",
  "097741",
  "232741",
  "090741",
  "092741",
  "095741",
  "112741",
];

/**
 * Pairs whose price series is quoted the other way round from the futures
 * contract (USD is the base). Long CAD futures is a short USDCAD position, a
 * long CHF futures is a short USDCHF position, and so on. Everything else on the
 * board is quoted with USD as the terms currency, or is the dollar index itself,
 * so a bid futures book reads as a bid dollar directly.
 *
 * This repeats `USD_BASE_PAIRS` from instruments.ts so the dollar-bias rule can
 * be read in one place.
 */
export const DOLLAR_INVERTED_PAIRS = new Set(["USDJPY", "USDCAD", "USDCHF", "USDMXN"]);

/**
 * Direction of the dollar implied by a futures reading: +1 dollar bid, -1
 * dollar offered, 0 flat. Inverted pairs flip the sign; DXY, USD-quote metals,
 * energy, equity and rate futures do not.
 */
export function dollarBiasFromCot(report: Pick<InstrumentReport, "pair" | "woDiff">): number {
  const direction = Math.sign(report.woDiff);
  if (direction === 0) return 0;
  if (report.pair === "DXY") return 1;
  return DOLLAR_INVERTED_PAIRS.has(report.pair) ? direction : -direction;
}

export function countDirectionalReadings(readings: number[]) {
  const positive = readings.filter((reading) => reading > 0).length;
  const negative = readings.filter((reading) => reading < 0).length;
  const bias = positive > negative ? "positive" : negative > positive ? "negative" : "mixed";
  return { positive, negative, bias } as const;
}
