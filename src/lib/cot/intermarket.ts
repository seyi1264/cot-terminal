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
 * Direction of the dollar implied by a futures reading: +1 dollar bid, -1
 * dollar offered, 0 flat.
 *
 * Every FX futures contract is quoted in US dollars per unit of the foreign
 * currency, so a bid foreign-currency book is a stronger foreign currency and a
 * weaker dollar. That is true for USDJPY, USDCAD, USDCHF and USDMXN exactly as
 * it is for EURUSD, so the inversion is applied once for every pair; applying it
 * to some pairs and not others inverted those four twice. The dollar index is
 * the only contract that is a direct dollar read.
 */
export function dollarBiasFromCot(report: Pick<InstrumentReport, "pair" | "woDiff">): number {
  const direction = Math.sign(report.woDiff);
  if (direction === 0) return 0;
  if (report.pair === "DXY") return 1;
  return -direction;
}

export function countDirectionalReadings(readings: number[]) {
  const positive = readings.filter((reading) => reading > 0).length;
  const negative = readings.filter((reading) => reading < 0).length;
  const bias = positive > negative ? "positive" : negative > positive ? "negative" : "mixed";
  return { positive, negative, bias } as const;
}
