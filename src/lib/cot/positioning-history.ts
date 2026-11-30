import type { InstrumentReport } from "./types";

/**
 * How often a COT positioning extreme retraced afterwards.
 *
 * Every sample is judged with the percentile that was visible **at that report**
 * (an expanding min/max over the prints before it), never with a range that
 * includes later history. The previous version derived both the percentile and
 * the "is this an extreme" test from the whole series, so it scored the present
 * reading as if it were a historical one and inflated the rate.
 */

/** Reports needed before a percentile means anything. */
export const MIN_HISTORY_REPORTS = 26;

export type ReversionSummary = {
  samples: number;
  reversions: Record<number, number>;
  reversionRates: Record<number, number>;
};

function emptySummary(horizons: number[]): ReversionSummary {
  return {
    samples: 0,
    reversions: Object.fromEntries(horizons.map((horizon) => [horizon, 0])),
    reversionRates: Object.fromEntries(horizons.map((horizon) => [horizon, 0])),
  };
}

/**
 * Percentile of `series[index]` within the points before it plus itself, as of
 * that report. Returns null until enough history exists.
 */
export function pointInTimePercentile(
  series: Array<{ w: number }>,
  index: number,
  minHistory = MIN_HISTORY_REPORTS,
): number | null {
  if (index < 0 || index >= series.length || index + 1 < minHistory) return null;
  let minimum = Number.POSITIVE_INFINITY;
  let maximum = Number.NEGATIVE_INFINITY;
  for (let cursor = 0; cursor <= index; cursor += 1) {
    const value = series[cursor]!.w;
    if (value < minimum) minimum = value;
    if (value > maximum) maximum = value;
  }
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || maximum === minimum) return 50;
  return ((series[index]!.w - minimum) / (maximum - minimum)) * 100;
}

/** The latest reading's percentile, as of itself. */
export function currentPointInTimePercentile(report: Pick<InstrumentReport, "series">): number | null {
  return pointInTimePercentile(report.series, report.series.length - 1);
}

/**
 * Reversion counts over `horizons` reports for one series. A sample is an
 * extreme reading (percentile at or beyond `threshold`, or at or below
 * `100 - threshold`) that has a value `horizon` reports later.
 */
export function summarizeSeriesReversion(
  series: Array<{ w: number }>,
  threshold: number,
  horizons: number[],
): ReversionSummary {
  const summary = emptySummary(horizons);
  if (!horizons.length) return summary;
  const maxHorizon = Math.max(0, ...horizons);

  for (let index = MIN_HISTORY_REPORTS - 1; index < series.length; index += 1) {
    if (index + maxHorizon >= series.length) break;
    const percentile = pointInTimePercentile(series, index);
    if (percentile == null) continue;
    const upperExtreme = percentile >= threshold;
    const lowerExtreme = percentile <= 100 - threshold;
    if (!upperExtreme && !lowerExtreme) continue;
    summary.samples += 1;
    const current = series[index]!.w;
    for (const horizon of horizons) {
      if (index + horizon >= series.length) continue;
      const future = series[index + horizon]!.w;
      if ((upperExtreme && future < current) || (lowerExtreme && future > current)) {
        summary.reversions[horizon] = (summary.reversions[horizon] ?? 0) + 1;
      }
    }
  }

  summary.reversionRates = Object.fromEntries(
    horizons.map((horizon) => [
      horizon,
      summary.samples ? Math.round(((summary.reversions[horizon] ?? 0) / summary.samples) * 100) : 0,
    ]),
  );
  return summary;
}

/** Reversion counts pooled across every market on the board. */
export function summarizeBoardReversion(
  reports: InstrumentReport[],
  threshold: number,
  horizons: number[],
): ReversionSummary {
  const total = emptySummary(horizons);
  for (const report of reports) {
    const summary = summarizeSeriesReversion(report.series, threshold, horizons);
    total.samples += summary.samples;
    for (const horizon of horizons) {
      total.reversions[horizon] = (total.reversions[horizon] ?? 0) + (summary.reversions[horizon] ?? 0);
    }
  }
  total.reversionRates = Object.fromEntries(
    horizons.map((horizon) => [
      horizon,
      total.samples ? Math.round(((total.reversions[horizon] ?? 0) / total.samples) * 100) : 0,
    ]),
  );
  return total;
}

/** The board's four-week reversion figure, at the threshold the panel shows. */
export function summarizeExtremeReversion(reports: InstrumentReport[], threshold = 90) {
  const summary = summarizeBoardReversion(reports, threshold, [4]);
  return {
    samples: summary.samples,
    reversions: summary.reversions[4] ?? 0,
    reversionRate: summary.reversionRates[4] ?? 0,
  };
}

export function summarizeExtremeReversionAtHorizons(
  series: Array<{ w: number }>,
  threshold: number,
  horizons: number[],
): ReversionSummary {
  return summarizeSeriesReversion(series, threshold, horizons);
}
