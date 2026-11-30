import assert from "node:assert/strict";
import test from "node:test";
import {
  forceOf,
  lastSwings,
  momentumOf,
  readForceOfPrice,
  readMarketSequence,
  readTimeframeForce,
  toMonthly,
  trendOf,
  type Candle,
} from "./force-price.ts";

function candle(index: number, close: number, spread = 1): Candle {
  return {
    date: new Date(Date.UTC(2024, 0, 1 + index * 7)).toISOString().slice(0, 10),
    open: close - spread / 2,
    high: close + spread,
    low: close - spread,
    close,
  };
}

function series(closes: number[]): Candle[] {
  return closes.map((close, index) => candle(index, close));
}

test("a clean weekly uptrend reads trend up with the force up", () => {
  const candles = series([100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115]);
  const read = readTimeframeForce(candles, "weekly");
  assert.equal(read.trend, "up");
  assert.equal(read.momentum, "rising");
  assert.equal(read.tempForce, "up");
  assert.match(read.summary, /^Wk Trend up \/ Temp force up \/ Momentum rising$/);
});

test("a falling weekly series reads trend down with the force down", () => {
  const candles = series([115, 114, 113, 112, 111, 110, 109, 108, 107, 106, 105, 104, 103, 102, 101, 100]);
  const read = readTimeframeForce(candles, "weekly");
  assert.equal(read.trend, "down");
  assert.equal(read.tempForce, "down");
});

test("a book still rising under a downtrend is a paused force, not a short", () => {
  // Price dips then recovers inside the prior swing low: no clean trend.
  const candles = series([110, 108, 106, 107, 109, 111, 112, 111, 110, 111, 112, 113, 114, 115, 116, 115]);
  const read = readTimeframeForce(candles, "weekly");
  assert.equal(read.trend, "up");
  assert.equal(forceOf(read.trend, read.momentum), read.tempForce);
});

test("momentum near flat is paused rather than directional", () => {
  const closes = Array.from({ length: 16 }, (_, index) => 100 + (index % 2 === 0 ? 0.05 : -0.05));
  assert.equal(momentumOf(series(closes)).momentum, "paused");
  assert.equal(forceOf("up", "paused"), "flat");
  assert.equal(forceOf("range", "rising"), "paused");
});

test("weekly candles fold into calendar months, last month wins", () => {
  const candles: Candle[] = [
    { date: "2025-01-06", open: 10, high: 12, low: 9, close: 11 },
    { date: "2025-01-27", open: 11, high: 15, low: 10, close: 14 },
    { date: "2025-02-03", open: 14, high: 16, low: 13, close: 15 },
  ];
  const monthly = toMonthly(candles);
  assert.equal(monthly.length, 2);
  assert.deepEqual(monthly[0], { date: "2025-01-01", open: 10, high: 15, low: 9, close: 14 });
  assert.equal(monthly[1]!.close, 15);
});

test("lastSwings needs candles on both sides of the pivot", () => {
  const swings = lastSwings(series([10, 11, 20, 12, 11, 9, 8, 7, 6, 8]));
  assert.equal(swings.high, 21);
  assert.equal(swings.low, 5);
});

test("monthly and weekly agreeing is reported as aligned, disagreement as wait", () => {
  const rising = series(Array.from({ length: 60 }, (_, index) => 100 + index));
  const aligned = readForceOfPrice(rising);
  assert.ok(aligned);
  assert.equal(aligned!.aligned, true);
  assert.match(aligned!.headline, /both up/);

  const choppy = series(Array.from({ length: 60 }, (_, index) => 100 + Math.sin(index / 2) * 5));
  const mixed = readForceOfPrice(choppy);
  assert.ok(mixed);
  assert.match(mixed!.detail, /wait|disagree|paused/i);

  assert.equal(readForceOfPrice(series([100, 101, 102])), null);
});

test("his sequence: book high and shrinking near the high is profit taking", () => {
  const read = readMarketSequence({
    percentile: 88,
    netChange: -4_000,
    lastClose: 98,
    recentHigh: 100,
    recentLow: 60,
  });
  assert.equal(read.stage, "profit-taking");
  assert.match(read.detail, /fuel for the next move/i);
});

test("his sequence: book turning with price off the high is distribution", () => {
  const read = readMarketSequence({
    percentile: 80,
    netChange: -4_000,
    lastClose: 65,
    recentHigh: 100,
    recentLow: 60,
  });
  assert.equal(read.stage, "distribution");
});

test("his sequence: book low and rebuilding is re-accumulation", () => {
  const read = readMarketSequence({
    percentile: 12,
    netChange: 3_000,
    lastClose: 62,
    recentHigh: 100,
    recentLow: 60,
  });
  assert.equal(read.stage, "accumulation");
  const rebuilding = readMarketSequence({
    percentile: 30,
    netChange: -1_500,
    lastClose: 70,
    recentHigh: 100,
    recentLow: 60,
  });
  assert.equal(rebuilding.stage, "re-accumulation");
});

test("a market with no edge gets the wait instruction instead of a trade", () => {
  const read = readMarketSequence({
    percentile: 50,
    netChange: 0,
    lastClose: 80,
    recentHigh: 100,
    recentLow: 60,
  });
  assert.equal(read.stage, "range");
  assert.match(read.detail, /best trade is waiting/i);
});
