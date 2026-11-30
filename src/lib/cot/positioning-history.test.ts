import assert from "node:assert/strict";
import test from "node:test";
import {
  MIN_HISTORY_REPORTS,
  currentPointInTimePercentile,
  pointInTimePercentile,
  summarizeBoardReversion,
  summarizeExtremeReversion,
  summarizeExtremeReversionAtHorizons,
  summarizeSeriesReversion,
} from "./positioning-history.ts";

function report(values: number[]) {
  return { series: values.map((w) => ({ w })) } as Parameters<typeof summarizeExtremeReversion>[0][number];
}

/** A climbing series, so the latest print is the upper extreme. */
function climbing(count = MIN_HISTORY_REPORTS + 8): number[] {
  return Array.from({ length: count }, (_, index) => index);
}

function percentWithin(values: number[]) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  return max === min ? 50 : ((values.at(-1)! - min) / (max - min)) * 100;
}

test("the percentile at a report ignores every later print", () => {
  const values = [...climbing(), 0, 0];
  const series = values.map((w) => ({ w }));
  const index = MIN_HISTORY_REPORTS + 2;
  const atTime = pointInTimePercentile(series, index);
  assert.ok(atTime !== null);
  assert.equal(atTime, percentWithin(values.slice(0, index + 1)));
  // Including the later collapse would move the percentile a long way.
  assert.notEqual(atTime, percentWithin(values));
  assert.equal(pointInTimePercentile(series, 0), null, "no percentile without enough history");
});

test("upper-tail extremes count retracement rather than further expansion", () => {
  const values = [...climbing(), -50];
  const summary = summarizeSeriesReversion(values.map((w) => ({ w })), 90, [1]);
  assert.ok(summary.samples >= 1);
  assert.ok(summary.reversions[1]! >= 1);
});

test("lower-tail extremes count retracement rather than further decline", () => {
  const values = Array.from({ length: MIN_HISTORY_REPORTS + 8 }, (_, index) => -index);
  values.push(50);
  const summary = summarizeSeriesReversion(values.map((w) => ({ w })), 90, [1]);
  assert.ok(summary.samples >= 1);
  assert.ok(summary.reversions[1]! >= 1);
});

test("continuation after an extreme is not counted as a reversion", () => {
  const summary = summarizeSeriesReversion(climbing().map((w) => ({ w })), 90, [1, 4]);
  assert.ok(summary.samples >= 1);
  assert.equal(summary.reversions[1], 0);
  assert.equal(summary.reversions[4], 0);
  assert.equal(summary.reversionRates[4], 0);
});

test("the leading reports are not treated as historical extremes", () => {
  const short = climbing(MIN_HISTORY_REPORTS - 1).map((w) => ({ w }));
  assert.equal(summarizeSeriesReversion(short, 90, [1]).samples, 0);
  const series = Array.from({ length: MIN_HISTORY_REPORTS }, (_, index) => ({ w: index }));
  assert.equal(pointInTimePercentile(series, MIN_HISTORY_REPORTS - 2), null);
  assert.notEqual(pointInTimePercentile(series, MIN_HISTORY_REPORTS - 1), null);
});

test("a flat series is mid-range, not an extreme", () => {
  const flat = Array.from({ length: MIN_HISTORY_REPORTS + 4 }, () => ({ w: 0 }));
  assert.equal(summarizeSeriesReversion(flat, 90, [4]).samples, 0);
});

test("the latest reading is scored against its own history only", () => {
  const values = climbing();
  const percentile = currentPointInTimePercentile({ series: values.map((w) => ({ w })) } as Parameters<typeof currentPointInTimePercentile>[0]);
  assert.equal(percentile, 100);
});

test("the board pools every market and matches the four-week helper", () => {
  const reports = [report(climbing()), report(climbing().map((value) => -value))];
  const pooled = summarizeBoardReversion(reports, 90, [4]);
  const helper = summarizeExtremeReversion(reports);
  assert.equal(helper.samples, pooled.samples);
  assert.equal(helper.reversions, pooled.reversions[4]);
  assert.equal(helper.reversionRate, pooled.reversionRates[4]);
});

test("multi-horizon rates keep COT reversion counts and one denominator", () => {
  const values = [...climbing(), -50, -40];
  const series = values.map((w) => ({ w }));
  const summary = summarizeExtremeReversionAtHorizons(series, 90, [1, 4]);
  assert.equal(summary.samples, summarizeSeriesReversion(series, 90, [1, 4]).samples);
  assert.ok(summary.reversions[1]! >= 1);
  assert.equal(summary.reversions[1], summary.reversions[4], "both horizons see the same retracement here");
});
