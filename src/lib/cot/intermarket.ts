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
 * This derives USD strength, not the quoted spot-pair direction. A positive
 * foreign-currency futures book implies a stronger foreign currency and a weaker
 * dollar regardless of whether the chart is EURUSD or USDJPY. Pair-side display
 * inversion is handled separately by `instruments.ts`; the dollar index is the
 * only contract here that is a direct dollar read.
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
