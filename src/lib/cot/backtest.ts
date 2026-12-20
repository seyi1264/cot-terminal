import { biasInPairQuote } from "./instruments.ts";
import type {
  CotRawRow,
  FlowKind,
  FlowReading,
  GroupPrint,
  GroupSnapshot,
  Stance,
  TraderGroup,
  TradingSignal,
  WeeklyPrint,
} from "./types.ts";

/**
 * Point-in-time backtest for the COT reading.
 *
 * The scoring rules below are a faithful re-implementation of `scoreReading` /
 * `buildTradingSignal` / `buildConfluenceScore` in `white-oak.ts`, with one
 * deliberate difference: every percentile and window is computed from the
 * history that was available *at that report*, never from the full series.
 * `white-oak.ts` is the source of truth for the rules; if a rule changes there,
 * change it here too (the unit test pins each rule's point value).
 */

const AVG_WINDOW = 13;
const FLOW_EPS = 80;

export const DEFAULT_MIN_HISTORY = 26;
export const DEFAULT_HORIZONS = [1, 4, 13, 26] as const;

/** Trade direction a stance implies for the instrument's backtested price series. */
export type Direction = 1 | -1 | 0;

export type StanceReading = {
  index: number;
  date: string;
  woDiff: number;
  woDiffChange: number;
  /** Percentile of woDiff within the window visible at this report. */
  woIndex: number;
  noncomm: GroupSnapshot;
  comm: GroupSnapshot;
  retail: GroupSnapshot;
  score: number;
  stance: Stance;
  distribution: boolean;
  tradingSignal: TradingSignal;
  /** +1 bid, -1 offer, 0 balanced, before any inversion for the quote. */
  direction: Direction;
};

function num(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Same linear percentile `cotIndex` in white-oak.ts uses, but over an explicit window. */
export function percentile(value: number, window: number[]): number {
  if (window.length === 0) return 50;
  let min = window[0]!;
  let max = window[0]!;
  for (const candidate of window) {
    if (candidate < min) min = candidate;
    if (candidate > max) max = candidate;
  }
  if (max === min) return 50;
  return ((value - min) / (max - min)) * 100;
}

function isDistributionSetup(nc: GroupSnapshot, comm: GroupSnapshot, woDiff: number): boolean {
  return comm.net < 0 && nc.net > 0 && woDiff > 0 && comm.index <= 35 && nc.index >= 65;
}

function classifyFlow(dLong: number, dShort: number, dNet: number, net: number, group: TraderGroup): FlowReading {
  const magnitude = Math.max(Math.abs(dLong), Math.abs(dShort), Math.abs(dNet));
  if (magnitude < FLOW_EPS) return labelFlow("unchanged", group);
  if (dLong > FLOW_EPS && dShort > FLOW_EPS) return labelFlow("two-way", group);
  if (dLong < -FLOW_EPS && dShort < -FLOW_EPS) return labelFlow("liquidation", group);
  if (dNet > FLOW_EPS) {
    if (dLong > 0 && dShort <= FLOW_EPS) return labelFlow(net >= 0 ? "accum-long" : "cover-short", group);
    if (dShort < 0) return labelFlow("cover-short", group);
    return labelFlow("accum-long", group);
  }
  if (dNet < -FLOW_EPS) {
    if (dShort > 0 && dLong <= FLOW_EPS) return labelFlow(net <= 0 ? "accum-short" : "fade-long", group);
    if (dLong < 0) return labelFlow(net > 0 ? "profit-long" : "accum-short", group);
    return labelFlow("accum-short", group);
  }
  return labelFlow("unchanged", group);
}

function labelFlow(kind: FlowKind, group: TraderGroup): FlowReading {
  const raw: Record<FlowKind, string> = {
    "accum-long": "Accumulating longs",
    "accum-short": "Accumulating shorts",
    "profit-long": "Profit taking (longs)",
    "profit-short": "Profit taking (shorts)",
    "cover-short": "Covering shorts",
    "fade-long": "Fading the long",
    "two-way": "Both sides adding",
    liquidation: "Liquidating",
    unchanged: "Quiet",
  };
  const commercial: Partial<Record<FlowKind, string>> = {
    "accum-short": "Hedging a rise",
    "accum-long": "Hedging a decline",
    "profit-short": "Unwinding upside hedges",
    "cover-short": "Unwinding upside hedges",
    "profit-long": "Unwinding downside hedges",
    "fade-long": "Hedging a decline",
    "two-way": "Book expanding",
    liquidation: "Book shrinking",
  };
  const label = raw[kind];
  return { kind, label, woLabel: group === "comm" ? (commercial[kind] ?? label) : label };
}

function isRetailExtremeAgainstWo(retailNet: number, retailIndex: number, woDiff: number): boolean {
  return (retailNet > 0 && retailIndex >= 75 && woDiff < 0) || (retailNet < 0 && retailIndex <= 25 && woDiff > 0);
}
/** Mirrors `rowsToPrints` in white-oak.ts: one print per CFTC report date, ascending. */
export function weeklyPrints(rows: CotRawRow[]): WeeklyPrint[] {
  const sorted = [...rows].sort((left, right) =>
    left.report_date_as_yyyy_mm_dd.slice(0, 10).localeCompare(right.report_date_as_yyyy_mm_dd.slice(0, 10)),
  );
  return sorted.map((row) => {
    const noncomm: GroupPrint = {
      long: num(row.noncomm_positions_long_all),
      short: num(row.noncomm_positions_short_all),
      spread: num(row.noncomm_postions_spread_all),
      net: 0,
      dLong: num(row.change_in_noncomm_long_all),
      dShort: num(row.change_in_noncomm_short_all),
      dNet: 0,
    };
    noncomm.net = noncomm.long - noncomm.short;
    noncomm.dNet = noncomm.dLong - noncomm.dShort;
    const comm: GroupPrint = {
      long: num(row.comm_positions_long_all),
      short: num(row.comm_positions_short_all),
      spread: 0,
      net: 0,
      dLong: num(row.change_in_comm_long_all),
      dShort: num(row.change_in_comm_short_all),
      dNet: 0,
    };
    comm.net = comm.long - comm.short;
    comm.dNet = comm.dLong - comm.dShort;
    const retail: GroupPrint = {
      long: num(row.nonrept_positions_long_all),
      short: num(row.nonrept_positions_short_all),
      spread: 0,
      net: 0,
      dLong: num(row.change_in_nonrept_long_all),
      dShort: num(row.change_in_nonrept_short_all),
      dNet: 0,
    };
    retail.net = retail.long - retail.short;
    retail.dNet = retail.dLong - retail.dShort;
    return {
      date: row.report_date_as_yyyy_mm_dd.slice(0, 10),
      oi: num(row.open_interest_all),
      oiChange: num(row.change_in_open_interest_all),
      noncomm,
      comm,
      retail,
      woDiff: noncomm.net - comm.net,
    };
  });
}

/**
 * Percentile of the `woDiff` series at `index`, computed only over what was
 * visible at that report: either all history up to `index` (the app's basis) or
 * a trailing window of `window` reports.
 */
export function percentileAt(prints: Array<Pick<WeeklyPrint, "woDiff">>, index: number, window?: number): number {
  const start = window && window > 0 ? Math.max(0, index - window + 1) : 0;
  const values: number[] = [];
  for (let cursor = start; cursor <= index; cursor += 1) values.push(prints[cursor]!.woDiff);
  return percentile(prints[index]!.woDiff, values);
}

function snapshotAt(prints: WeeklyPrint[], index: number, group: TraderGroup, window?: number): GroupSnapshot {
  const start = window && window > 0 ? Math.max(0, index - window + 1) : 0;
  const latest = prints[index]!;
  const print = latest[group];
  const nets: number[] = [];
  for (let cursor = start; cursor <= index; cursor += 1) nets.push(prints[cursor]![group].net);
  const last13 = nets.slice(-AVG_WINDOW);
  const avg13 = mean(last13);
  let minAll = nets[0]!;
  let maxAll = nets[0]!;
  for (const value of nets) {
    if (value < minAll) minAll = value;
    if (value > maxAll) maxAll = value;
  }
  const total = print.long + print.short;
  const oi = latest.oi || 1;
  return {
    long: print.long,
    short: print.short,
    spread: print.spread,
    net: print.net,
    total,
    pctOiLong: (print.long / oi) * 100,
    pctOiShort: (print.short / oi) * 100,
    dLong: print.dLong,
    dShort: print.dShort,
    dNet: print.dNet,
    index: percentile(print.net, nets),
    avg13,
    vs13: print.net - avg13,
    minAll,
    maxAll,
    flow: classifyFlow(print.dLong, print.dShort, print.dNet, print.net, group),
  };
}

/** The same score and stance cut points as `scoreReading` in white-oak.ts. */
function scoreReading(
  woDiff: number,
  woIndex: number,
  nc: GroupSnapshot,
  comm: GroupSnapshot,
): { score: number; stance: Stance; distribution: boolean } {
  let score = 0;

  score += Math.sign(woDiff) * 2;

  // White Oak's extreme is a record first: the all-history high or low of the
  // institutional net, with the percentile as the fallback when it is not.
  const atRecordHigh = nc.net >= nc.maxAll && nc.net > nc.minAll;
  const atRecordLow = nc.net <= nc.minAll && nc.net < nc.maxAll;
  if (atRecordHigh) score += 2;
  else if (atRecordLow) score -= 2;
  else if (woIndex >= 80) score += 2;
  else if (woIndex >= 65) score += 1;
  else if (woIndex <= 20) score -= 2;
  else if (woIndex <= 35) score -= 1;

  // Distribution / top-risk is his context, never a scored factor.
  const distribution = isDistributionSetup(nc, comm, woDiff);

  if (nc.flow.kind === "accum-long" || nc.flow.kind === "cover-short") score += 1;
  if (nc.flow.kind === "accum-short" || nc.flow.kind === "profit-long" || nc.flow.kind === "fade-long") score -= 1;

  // Commercial book as inverse context, by one point each way.
  if (comm.net < 0 && nc.net > 0) score += 1;
  if (comm.net > 0 && nc.net < 0) score -= 1;

  score = Math.max(-10, Math.min(10, score));

  let stance: Stance = "balanced";
  if (score >= 6) stance = "strong-bid";
  else if (score >= 3) stance = "bid";
  else if (score <= -6) stance = "strong-offer";
  else if (score <= -3) stance = "offer";
  return { score, stance, distribution };
}

/** Mirrors `buildTradingSignal` in white-oak.ts. */
export function buildDirectionalSignal(
  comm: GroupSnapshot,
  noncomm: GroupSnapshot,
  distribution: boolean,
  pair = "",
): TradingSignal {
  const futuresInstitutional = noncomm.net > 0 && noncomm.dNet > 0
    ? "BULLISH"
    : noncomm.net < 0 && noncomm.dNet < 0
      ? "BEARISH"
      : "MIXED";
  const futuresCommercialHedge = comm.net < 0 ? "BULLISH" : comm.net > 0 ? "BEARISH" : "MIXED";
  const institutional = biasInPairQuote(pair, futuresInstitutional);
  const commercialHedge = biasInPairQuote(pair, futuresCommercialHedge);
  return {
    action: "WAIT",
    label: institutional === commercialHedge && institutional !== "MIXED"
      ? "COT context aligned"
      : institutional === "MIXED" || commercialHedge === "MIXED"
        ? "Insufficient confirmation"
        : "COT context conflicted",
    summary: distribution
      ? "The book is turning while price is still near its high: profit taking or distribution."
      : "Positioning provides a directional storyline that still requires price confirmation.",
    institutional,
    commercialHedge,
  };
}

function directionOf(stance: Stance): Direction {
  if (stance === "bid" || stance === "strong-bid") return 1;
  if (stance === "offer" || stance === "strong-offer") return -1;
  return 0;
}

/**
 * The reading the app would have shown for report `index`, using only prints
 * visible up to and including that report.
 */
export function readingAt(
  prints: WeeklyPrint[],
  index: number,
  options: { window?: number; pair?: string } = {},
): StanceReading {
  const latest = prints[index]!;
  const previous = prints[index - 1];
  const window = options.window;
  const start = window && window > 0 ? Math.max(0, index - window + 1) : 0;
  const woWindow: number[] = [];
  for (let cursor = start; cursor <= index; cursor += 1) woWindow.push(prints[cursor]!.woDiff);

  const noncomm = snapshotAt(prints, index, "noncomm", window);
  const comm = snapshotAt(prints, index, "comm", window);
  const retail = snapshotAt(prints, index, "retail", window);
  const woDiff = latest.woDiff;
  const woIndex = percentile(woDiff, woWindow);
  const { score, stance, distribution } = scoreReading(woDiff, woIndex, noncomm, comm);

  return {
    index,
    date: latest.date,
    woDiff,
    woDiffChange: previous ? woDiff - previous.woDiff : 0,
    woIndex,
    noncomm,
    comm,
    retail,
    score,
    stance,
    distribution,
    tradingSignal: buildDirectionalSignal(comm, noncomm, distribution, options.pair),
    direction: directionOf(stance),
  };
}

export type ConfluenceRead = {
  score: number;
  total: number;
  label: "HIGH CONFLUENCE" | "MID CONFLUENCE" | "LOW CONFLUENCE";
  checks: Array<{ label: string; active: boolean }>;
};

/** Mirrors `buildConfluenceScore` in white-oak.ts, on the point-in-time reading. */
export function confluenceAt(reading: StanceReading, prints: WeeklyPrint[], window?: number): ConfluenceRead {
  const dir = Math.sign(reading.woDiff);
  const start = window && window > 0 ? Math.max(0, reading.index - window + 1) : 0;
  const sizes: number[] = [];
  for (let cursor = start; cursor <= reading.index; cursor += 1) {
    sizes.push(prints[cursor]!.noncomm.long + prints[cursor]!.noncomm.short);
  }
  const averageBookSize = mean(sizes.slice(-13));
  const bookSize = reading.noncomm.long + reading.noncomm.short;
  const checks = [
    { label: "Institutional book directional", active: dir !== 0 },
    { label: "Commercial hedge context agrees", active: dir !== 0 && Math.sign(reading.comm.net) === -dir },
    { label: "Positioning at a record or extreme", active: reading.noncomm.net >= reading.noncomm.maxAll || reading.noncomm.net <= reading.noncomm.minAll || reading.woIndex >= 75 || reading.woIndex <= 25 },
    { label: "Institutional flow agrees", active: dir !== 0 && reading.noncomm.dNet !== 0 && Math.sign(reading.noncomm.dNet) === dir },
    { label: "Book size expanding", active: bookSize > 0 && bookSize >= averageBookSize },
  ];
  const score = checks.filter((check) => check.active).length;
  return {
    score,
    total: checks.length,
    label: score >= 4 ? "HIGH CONFLUENCE" : score >= 2 ? "MID CONFLUENCE" : "LOW CONFLUENCE",
    checks,
  };
}

export type PriceBar = { date: string; close: number };

/** CFTC publishes the Tuesday print on the following Friday: the first actionable bar. */
export function releaseDate(reportDate: string): string {
  const date = new Date(`${reportDate.slice(0, 10)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 3);
  return date.toISOString().slice(0, 10);
}

function firstBarAtOrAfter(bars: PriceBar[], date: string): number {
  for (let index = 0; index < bars.length; index += 1) {
    if (bars[index]!.date.slice(0, 10) >= date) return index;
  }
  return -1;
}

export type BacktestRow = {
  date: string;
  released: string;
  entryIndex: number;
  stance: Stance;
  direction: Direction;
  score: number;
  woIndex: number;
  confluence: number;
  signal: TradingSignal["label"];
  /** Close-to-close return of the instrument's price series over the horizon. */
  rawReturns: Record<number, number | null>;
};

export type BuildRowsOptions = {
  horizons: number[];
  pair?: string;
  window?: number;
  minHistory?: number;
  start?: string;
  end?: string;
};

/**
 * One row per report that had enough history and enough forward price to score.
 * Nothing is filtered by stance here, so every downstream statistic is computed
 * on the same observable population.
 */
export function buildBacktestRows(
  prints: WeeklyPrint[],
  bars: PriceBar[],
  options: BuildRowsOptions,
): BacktestRow[] {
  const horizons = options.horizons;
  const minHistory = options.minHistory ?? DEFAULT_MIN_HISTORY;
  const maxHorizon = horizons.length ? Math.max(...horizons) : 0;
  const sortedBars = [...bars].filter((bar) => Number.isFinite(bar.close)).sort((left, right) => left.date.localeCompare(right.date));
  const rows: BacktestRow[] = [];

  for (let index = 0; index < prints.length; index += 1) {
    const date = prints[index]!.date;
    if (options.start && date < options.start) continue;
    if (options.end && date > options.end) continue;
    if (index + 1 < minHistory) continue;

    const released = releaseDate(date);
    const entryIndex = firstBarAtOrAfter(sortedBars, released);
    if (entryIndex < 0) continue;
    const lastNeeded = entryIndex + maxHorizon;
    if (lastNeeded >= sortedBars.length) continue;

    const reading = readingAt(prints, index, { window: options.window, pair: options.pair });
    const confluence = confluenceAt(reading, prints, options.window);
    const entryClose = sortedBars[entryIndex]!.close;
    const rawReturns: Record<number, number | null> = {};
    for (const horizon of horizons) {
      const exitClose = sortedBars[entryIndex + horizon]!.close;
      rawReturns[horizon] = entryClose > 0 && Number.isFinite(exitClose) ? exitClose / entryClose - 1 : null;
    }

    rows.push({
      date,
      released,
      entryIndex,
      stance: reading.stance,
      direction: reading.direction,
      score: reading.score,
      woIndex: reading.woIndex,
      confluence: confluence.score,
      signal: reading.tradingSignal.label,
      rawReturns,
    });
  }

  return rows;
}

/**
 * Greedily keeps rows at least `horizon` bars apart within one instrument, so
 * outcomes do not overlap. Selection ignores stance, keeping the subset
 * representative of the whole population rather than of one bucket.
 */
export function independentRows(rows: BacktestRow[], horizon: number): BacktestRow[] {
  const sorted = [...rows].sort((left, right) => left.entryIndex - right.entryIndex);
  const kept: BacktestRow[] = [];
  let lastEntry = Number.NEGATIVE_INFINITY;
  for (const row of sorted) {
    if (row.rawReturns[horizon] == null) continue;
    if (row.entryIndex - lastEntry < horizon) continue;
    kept.push(row);
    lastEntry = row.entryIndex;
  }
  return kept;
}

export type Outcome = { signed: number; up: boolean; raw: number };

/** Signed outcome of acting on the stance: bid +1, offer -1, balanced excluded. */
export function outcomeOf(row: BacktestRow, horizon: number): Outcome | null {
  const raw = row.rawReturns[horizon];
  if (raw == null || !Number.isFinite(raw) || row.direction === 0) return null;
  const signed = row.direction * raw;
  return { signed, up: signed > 0, raw };
}

/** Same as outcomeOf, but in percentage points, which is what reports show. */
export function signedPercent(row: BacktestRow, horizon: number): number | null {
  const outcome = outcomeOf(row, horizon);
  return outcome ? outcome.signed * 100 : null;
}

export type StanceStats = {
  samples: number;
  hits: number;
  hitRate: number;
  meanSigned: number;
  medianSigned: number;
  stdevSigned: number;
  meanRaw: number;
  upRate: number;
  worst: number;
  best: number;
};

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export function stdev(values: number[]): number {
  if (values.length < 2) return 0;
  const average = mean(values);
  const variance = values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

export function describeOutcomes(outcomes: Outcome[]): StanceStats {
  const signed = outcomes.map((outcome) => outcome.signed);
  const hits = signed.filter((value) => value > 0).length;
  return {
    samples: signed.length,
    hits,
    hitRate: signed.length ? (hits / signed.length) * 100 : 0,
    meanSigned: mean(signed),
    medianSigned: median(signed),
    stdevSigned: stdev(signed),
    meanRaw: mean(outcomes.map((outcome) => outcome.raw)),
    upRate: outcomes.length ? (outcomes.filter((outcome) => outcome.raw > 0).length / outcomes.length) * 100 : 0,
    worst: signed.length ? Math.min(...signed) : 0,
    best: signed.length ? Math.max(...signed) : 0,
  };
}

/** Two-proportion z for the stance bucket against the full population's rate. */
export function twoProportionZ(hits: number, total: number, baselineHits: number, baselineTotal: number): number | null {
  if (total <= 0 || baselineTotal <= 0) return null;
  const pooled = (hits + baselineHits) / (total + baselineTotal);
  const standardError = Math.sqrt(pooled * (1 - pooled) * (1 / total + 1 / baselineTotal));
  if (standardError === 0) return null;
  return (hits / total - baselineHits / baselineTotal) / standardError;
}

/** One-sided p for a positive edge, from the z statistic (Abramowitz–Stegun 7.1.26). */
export function positiveEdgeP(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? (1 - erf) / 2 : 1 - (1 - erf) / 2;
}
