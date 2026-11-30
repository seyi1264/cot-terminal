import assert from "node:assert/strict";
import test from "node:test";
import {
  buildBacktestRows,
  confluenceAt,
  DEFAULT_HORIZONS,
  describeOutcomes,
  independentRows,
  outcomeOf,
  percentileAt,
  positiveEdgeP,
  readingAt,
  releaseDate,
  weeklyPrints,
} from "./backtest.ts";
import type { CotRawRow } from "./types.ts";
import { analyzeInstrument } from "./white-oak.ts";
import { INSTRUMENTS } from "./instruments.ts";

function row(index: number, overrides: Partial<CotRawRow> = {}): CotRawRow {
  const date = new Date(Date.UTC(2020, 0, 7 + index * 7)).toISOString().slice(0, 10);
  return {
    cftc_contract_market_code: "099741",
    report_date_as_yyyy_mm_dd: date,
    open_interest_all: 400_000 + index * 1_000,
    noncomm_positions_long_all: 100_000,
    noncomm_positions_short_all: 60_000,
    noncomm_postions_spread_all: 5_000,
    comm_positions_long_all: 50_000,
    comm_positions_short_all: 120_000,
    nonrept_positions_long_all: 40_000,
    nonrept_positions_short_all: 20_000,
    change_in_open_interest_all: 1_000,
    change_in_noncomm_long_all: 0,
    change_in_noncomm_short_all: 0,
    change_in_comm_long_all: 0,
    change_in_comm_short_all: 0,
    change_in_nonrept_long_all: 0,
    change_in_nonrept_short_all: 0,
    ...overrides,
  };
}

/** A wavy but deterministic series so every stance bucket shows up. */
function syntheticRows(count = 80): CotRawRow[] {
  const rows: CotRawRow[] = [];
  for (let index = 0; index < count; index += 1) {
    const wave = Math.sin(index / 3) * 60_000;
    const drift = index * 400;
    const long = Math.round(120_000 + wave + drift);
    const short = Math.round(120_000 - wave * 0.6 + drift * 0.5);
    rows.push(
      row(index, {
        noncomm_positions_long_all: long,
        noncomm_positions_short_all: short,
        change_in_noncomm_long_all: index === 0 ? 0 : long - Math.round(120_000 + Math.sin((index - 1) / 3) * 60_000 + (index - 1) * 400),
        change_in_noncomm_short_all: index === 0 ? 0 : short - Math.round(120_000 - Math.sin((index - 1) / 3) * 36_000 + (index - 1) * 200),
      }),
    );
  }
  return rows;
}

function barsFrom(rows: CotRawRow[], drift = 0.15): Array<{ date: string; close: number }> {
  return rows.map((entry, index) => ({
    date: releaseDate(entry.report_date_as_yyyy_mm_dd).slice(0, 10),
    close: 100 * (1 + drift / 100) ** index,
  }));
}

test("weeklyPrints mirrors the production nets and White Oak difference", () => {
  const prints = weeklyPrints([row(1), row(0)]);
  assert.equal(prints.length, 2);
  assert.ok(prints[0]!.date < prints[1]!.date, "prints must be sorted ascending");
  assert.equal(prints[0]!.noncomm.net, 40_000);
  assert.equal(prints[0]!.comm.net, -70_000);
  assert.equal(prints[0]!.retail.net, 20_000);
  assert.equal(prints[0]!.woDiff, 110_000);
});

test("readingAt matches the live app's score and stance at every history cut", () => {
  const rows = syntheticRows();
  const prints = weeklyPrints(rows);
  const definition = INSTRUMENTS.find((instrument) => instrument.code === "099741")!;
  const seen = new Set<string>();
  for (const cut of [20, 30, 40, 55, prints.length - 1]) {
    const prefix = rows.slice(0, cut + 1);
    const reading = readingAt(weeklyPrints(prefix), cut);
    const report = analyzeInstrument(definition, prefix);
    assert.ok(report, `analyzeInstrument returned nothing at cut ${cut}`);
    assert.equal(reading.score, report.score);
    assert.equal(reading.stance, report.stance);
    assert.equal(reading.woIndex, report.woIndex);
    assert.equal(reading.noncomm.index, report.noncomm.index);
    assert.equal(reading.comm.index, report.comm.index);
    assert.equal(reading.retail.index, report.retail.index);
    assert.equal(reading.tradingSignal.label, report.tradingSignal.label);
    seen.add(reading.stance);
  }
  assert.ok(seen.size >= 2, `expected more than one stance across cuts, saw ${[...seen].join(", ")}`);
});

test("score follows white-oak.ts: institutions net long of the hedgers is bid, net short is offer", () => {
  const rows = [
    row(0, { noncomm_positions_long_all: 60_000, comm_positions_short_all: 60_000 }),
    row(1, { noncomm_positions_long_all: 160_000, comm_positions_short_all: 60_000 }),
  ];
  const prints = weeklyPrints(rows);
  const reading = readingAt(prints, 1);
  // Institutional net is at its all-history high (+2), the WO difference is
  // positive (+2) and the commercial book confirms the institutional read (+1).
  assert.equal(reading.woIndex, 100);
  assert.equal(reading.score, 5);
  assert.equal(reading.stance, "bid");

  const falling = [
    row(0, { noncomm_positions_long_all: 160_000, comm_positions_long_all: 130_000 }),
    row(1, {
      noncomm_positions_long_all: 40_000,
      noncomm_positions_short_all: 160_000,
      comm_positions_long_all: 200_000,
    }),
  ];
  const fallingReading = readingAt(weeklyPrints(falling), 1);
  // Institutional net is at its all-history low (-2), the WO difference is
  // negative (-2) and the hedgers are net long against a net-short
  // institutional book (-1): -5, still inside the offer cut.
  assert.equal(fallingReading.woIndex, 0);
  assert.equal(fallingReading.score, -5);
  assert.equal(fallingReading.stance, "offer");
});

test("a narrow range still yields a bid or offer stance, never a crash", () => {
  const rows = syntheticRows();
  const prints = weeklyPrints(rows);
  const seen = new Set<string>();
  for (let index = 0; index < prints.length; index += 1) {
    const reading = readingAt(prints, index);
    seen.add(reading.stance);
    assert.ok(Number.isFinite(reading.score));
    assert.ok(reading.woIndex >= 0 && reading.woIndex <= 100);
    assert.ok(reading.score >= -10 && reading.score <= 10);
  }
  assert.ok(seen.size >= 3, `expected several stance buckets, saw ${[...seen].join(", ")}`);
});

test("trailing windows keep the percentile inside the window", () => {
  const prints = syntheticRows(60);
  const expanding = percentileAt(prints, 59);
  const trailing = percentileAt(prints, 59, 13);
  assert.notEqual(expanding, trailing);
  const windowValues = prints.slice(47).map((print) => print.woDiff);
  const last = prints[59]!.woDiff;
  assert.equal(trailing, ((last - Math.min(...windowValues)) / (Math.max(...windowValues) - Math.min(...windowValues))) * 100);
});

test("buildBacktestRows never looks past the Friday release of the report", () => {
  const rows = syntheticRows();
  const prints = weeklyPrints(rows);
  const bars = barsFrom(rows);
  const built = buildBacktestRows(prints, bars, { horizons: [...DEFAULT_HORIZONS] });
  assert.ok(built.length > 0);
  for (const entry of built) {
    assert.equal(entry.released, releaseDate(entry.date));
    assert.ok(bars[entry.entryIndex]!.date >= entry.released);
    assert.ok(entry.entryIndex >= 1, "the first bar at or after release is the entry");
    assert.ok(bars[entry.entryIndex - 1]!.date < entry.released);
  }
});

test("rows without enough forward price are dropped, not partially filled", () => {
  const rows = syntheticRows();
  const prints = weeklyPrints(rows);
  const bars = barsFrom(rows).slice(0, 40);
  const built = buildBacktestRows(prints, bars, { horizons: [4] });
  for (const entry of built) {
    assert.notEqual(entry.rawReturns[4], null);
    assert.ok(entry.entryIndex + 4 < bars.length);
  }
  assert.ok(built.length < prints.length);
});

test("independentRows keeps non-overlapping samples and ignores stance", () => {
  const rows = syntheticRows();
  const prints = weeklyPrints(rows);
  const bars = barsFrom(rows);
  const built = buildBacktestRows(prints, bars, { horizons: [4] });
  const independent = independentRows(built, 4);
  const builtEntries = new Set(built.map((entry) => entry.date));
  for (let index = 1; index < independent.length; index += 1) {
    assert.ok(independent[index]!.entryIndex - independent[index - 1]!.entryIndex >= 4);
  }
  for (const entry of independent) assert.ok(builtEntries.has(entry.date));
  assert.ok(independent.length > 0);
  assert.ok(independent.length <= Math.ceil(built.length / 4) + 1);
});

test("outcomeOf flips the sign for an offer stance and skips balanced", () => {
  const bid = { date: "2020-01-07", released: "2020-01-10", entryIndex: 1, stance: "bid" as const, direction: 1 as const, score: 4, woIndex: 70, confluence: 4, signal: "COT context aligned" as const, rawReturns: { 4: 0.05 } };
  const offer = { ...bid, stance: "offer" as const, direction: -1 as const, rawReturns: { 4: 0.05 } };
  const balanced = { ...bid, direction: 0 as const };
  assert.equal(outcomeOf(bid, 4)!.signed, 0.05);
  assert.equal(outcomeOf(offer, 4)!.signed, -0.05);
  assert.equal(outcomeOf(balanced, 4), null);
});

test("describeOutcomes and the z test report a bucket against its baseline", () => {
  const stats = describeOutcomes([
    { signed: 0.02, up: true, raw: 0.02 },
    { signed: -0.01, up: false, raw: 0.01 },
    { signed: 0.03, up: true, raw: 0.03 },
  ]);
  assert.equal(stats.samples, 3);
  assert.equal(stats.hits, 2);
  assert.equal(stats.hitRate, (2 / 3) * 100);
  assert.equal(stats.meanRaw, 0.02);
  assert.ok(positiveEdgeP(1.96) < 0.05);
  assert.ok(positiveEdgeP(0) > 0.4 && positiveEdgeP(0) < 0.6);
  assert.ok(positiveEdgeP(-1.96) > 0.9);
});

test("confluenceAt counts the five institutional checks", () => {
  const rows = syntheticRows();
  const prints = weeklyPrints(rows);
  const reading = readingAt(prints, prints.length - 1);
  const confluence = confluenceAt(reading, prints);
  assert.equal(confluence.total, 5);
  assert.equal(confluence.score, confluence.checks.filter((check) => check.active).length);
  assert.ok(confluence.checks.every((check) => !/retail|open interest/i.test(check.label)), "retail and open interest are not COT agreement checks");
  assert.match(confluence.label, /CONFLUENCE$/);
});
