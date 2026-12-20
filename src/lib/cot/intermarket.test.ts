import assert from "node:assert/strict";
import test from "node:test";
import { countDirectionalReadings, DOLLAR_COMPLEX_CODES, dollarBiasFromCot } from "./intermarket.ts";
import { biasInPairQuote, directionInPairQuote, USD_BASE_PAIRS } from "./instruments.ts";

test("dollar complex includes each FX future once", () => {
  assert.equal(DOLLAR_COMPLEX_CODES.length, 9);
  assert.equal(new Set(DOLLAR_COMPLEX_CODES).size, 9);
  assert.ok(DOLLAR_COMPLEX_CODES.includes("232741"));
  assert.ok(DOLLAR_COMPLEX_CODES.includes("112741"));
});

test("foreign-currency futures direction is inverted to derive USD bias", () => {
  assert.equal(dollarBiasFromCot({ pair: "DXY", woDiff: 10 }), 1);
  assert.equal(dollarBiasFromCot({ pair: "EURUSD", woDiff: 10 }), -1);
  assert.equal(dollarBiasFromCot({ pair: "USDJPY", woDiff: -10 }), 1);
  assert.equal(dollarBiasFromCot({ pair: "USDJPY", woDiff: 0 }), 0);
});

test("USD bias uses the same foreign-futures direction across pair quote orders", () => {
  // Bid CAD futures is a short USDCAD position: dollar offered, not dollar bid.
  assert.equal(dollarBiasFromCot({ pair: "USDCAD", woDiff: 50_000 }), -1);
  assert.equal(dollarBiasFromCot({ pair: "USDCHF", woDiff: 50_000 }), -1);
  assert.equal(dollarBiasFromCot({ pair: "USDMXN", woDiff: -50_000 }), 1);
  // A USD-terms pair still inverts.
  assert.equal(dollarBiasFromCot({ pair: "GBPUSD", woDiff: 50_000 }), -1);
});

test("USD-base pair quotes reverse foreign-currency futures direction", () => {
  assert.deepEqual([...USD_BASE_PAIRS].sort(), ["USDCAD", "USDCHF", "USDJPY", "USDMXN"]);
  for (const pair of USD_BASE_PAIRS) {
    assert.equal(directionInPairQuote(pair, 1), -1, `${pair} futures bid maps to pair offer`);
    assert.equal(directionInPairQuote(pair, -1), 1, `${pair} futures offer maps to pair bid`);
    assert.equal(biasInPairQuote(pair, "BULLISH"), "BEARISH");
    assert.equal(biasInPairQuote(pair, "BEARISH"), "BULLISH");
    assert.equal(biasInPairQuote(pair, "MIXED"), "MIXED");
  }
  assert.equal(directionInPairQuote("EURUSD", 1), 1);
  assert.equal(biasInPairQuote("EURUSD", "BULLISH"), "BULLISH");
});

test("direction summaries exclude flat readings from positive and negative counts", () => {
  assert.deepEqual(countDirectionalReadings([1, 1, 0, -1]), {
    positive: 2,
    negative: 1,
    bias: "positive",
  });
  assert.equal(countDirectionalReadings([0, 0]).bias, "mixed");
});
