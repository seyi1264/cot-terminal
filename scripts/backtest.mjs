#!/usr/bin/env node
/**
 * COT Terminal backtest: does the app's stance actually predict price?
 *
 *   node --experimental-strip-types scripts/backtest.mjs [options]
 *
 * For every CFTC report in history this rebuilds the reading the app would have
 * shown at that moment (only prints up to that report, the app's own scoring
 * rules), waits for the following Friday release, then measures the forward
 * move of the instrument's price over 1/4/13/26 weeks. A bid stance scores +1
 * and an offer stance -1, so a positive signed return means the stance was right.
 *
 * Options:
 *   --horizon=N        primary horizon for the tables (default 4)
 *   --min-history=N    reports required before a signal counts (default 26)
 *   --window=N         trailing reports for percentiles; 0/absent = expanding
 *   --start=YYYY-MM-DD only reports from this date
 *   --end=YYYY-MM-DD   only reports up to this date
 *   --symbols=EUR,XAU  limit to some instruments
 *   --refresh          ignore the cache and refetch COT and price data
 *   --csv=PATH         also write pooled row-level observations
 *   --json=PATH        override the JSON output path
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  buildBacktestRows,
  DEFAULT_HORIZONS,
  independentRows,
  outcomeOf,
  positiveEdgeP,
  signedPercent,
  stdev,
  weeklyPrints,
} from "../src/lib/cot/backtest.ts";

const CACHE_DIR = ".backtest-cache";
const REPORT_DIR = "backtest-reports";
const CFTC_URL = "https://publicreporting.cftc.gov/resource/6dca-aqww.json";
const PAGE_SIZE = 50_000;
const PRICE_START = "1990-01-01";
const STANCES = ["strong-bid", "bid", "balanced", "offer", "strong-offer"];
const SIGNALS = ["COT context aligned", "COT context conflicted", "Insufficient confirmation"];
const MIN_SAMPLES = 20;
const Z_95 = 1.96;

/**
 * `invert`: true when the price series is quoted the other way round from the
 * futures contract, so a bid futures book means a falling quote. Production
 * uses the same set (`USD_BASE_PAIRS` in instruments.ts); DXY is not inverted.
 */
const INSTRUMENTS = [
  { code: "099741", symbol: "EUR", pair: "EURUSD", priceSymbol: "EURUSD=X", invert: false },
  { code: "096742", symbol: "GBP", pair: "GBPUSD", priceSymbol: "GBPUSD=X", invert: false },
  { code: "097741", symbol: "JPY", pair: "USDJPY", priceSymbol: "JPY=X", invert: true },
  { code: "232741", symbol: "AUD", pair: "AUDUSD", priceSymbol: "AUDUSD=X", invert: false },
  { code: "090741", symbol: "CAD", pair: "USDCAD", priceSymbol: "CAD=X", invert: true },
  { code: "092741", symbol: "CHF", pair: "USDCHF", priceSymbol: "CHF=X", invert: true },
  { code: "112741", symbol: "NZD", pair: "NZDUSD", priceSymbol: "NZDUSD=X", invert: false },
  { code: "095741", symbol: "MXN", pair: "USDMXN", priceSymbol: "MXN=X", invert: true },
  { code: "098662", symbol: "DXY", pair: "DXY", priceSymbol: "DX-Y.NYB", invert: false },
  { code: "088691", symbol: "XAU", pair: "XAUUSD", priceSymbol: "GC=F", invert: false },
  { code: "084691", symbol: "XAG", pair: "XAGUSD", priceSymbol: "SI=F", invert: false },
  { code: "085692", symbol: "HG", pair: "HG", priceSymbol: "HG=F", invert: false },
  { code: "067651", symbol: "CL", pair: "CL", priceSymbol: "CL=F", invert: false },
  { code: "023651", symbol: "NG", pair: "NG", priceSymbol: "NG=F", invert: false },
  { code: "13874A", symbol: "ES", pair: "ES", priceSymbol: "ES=F", invert: false },
  { code: "209742", symbol: "NQ", pair: "NQ", priceSymbol: "NQ=F", invert: false },
  { code: "043602", symbol: "ZN", pair: "ZN", priceSymbol: "ZN=F", invert: false },
  { code: "020601", symbol: "ZB", pair: "ZB", priceSymbol: "ZB=F", invert: false },
  { code: "133741", symbol: "BTC", pair: "BTC", priceSymbol: "BTC-USD", invert: false },
];

function parseArgs(argv) {
  const options = {
    horizon: 4,
    minHistory: 26,
    window: 0,
    start: process.env.COT_BACKTEST_START || "",
    end: "",
    symbols: [],
    refresh: false,
    csv: "",
    json: "",
    help: false,
  };
  for (const arg of argv) {
    const [key, value = ""] = arg.replace(/^--/, "").split("=");
    if (key === "horizon") options.horizon = Number(value);
    else if (key === "min-history") options.minHistory = Number(value);
    else if (key === "window") options.window = Number(value);
    else if (key === "start") options.start = value;
    else if (key === "end") options.end = value;
    else if (key === "symbols") options.symbols = value.split(",").map((symbol) => symbol.trim().toUpperCase()).filter(Boolean);
    else if (key === "refresh") options.refresh = true;
    else if (key === "csv") options.csv = value;
    else if (key === "json") options.json = value;
    else if (key === "help") options.help = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!DEFAULT_HORIZONS.includes(options.horizon)) throw new Error(`--horizon must be one of ${DEFAULT_HORIZONS.join(", ")}`);
  if (!Number.isFinite(options.minHistory) || options.minHistory < 8) throw new Error("--min-history must be at least 8, the app's own minimum");
  if (!Number.isFinite(options.window) || options.window < 0) throw new Error("--window must be zero or a positive number of reports");
  return options;
}

function usage() {
  console.log("Usage: node --experimental-strip-types scripts/backtest.mjs [--horizon=4] [--window=0] [--start=YYYY-MM-DD] [--symbols=EUR,XAU] [--refresh] [--csv=PATH] [--json=PATH]");
}

async function readCache(name) {
  try {
    return JSON.parse(await readFile(join(CACHE_DIR, name), "utf8"));
  } catch {
    return null;
  }
}

async function writeCache(name, value) {
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(join(CACHE_DIR, name), JSON.stringify(value));
}

const RETRY_STATUSES = new Set([403, 429, 500, 502, 503, 504]);

/**
 * CFTC sits behind a WAF that refuses some networks outright: 403 on every
 * path, dataset or portal home. Retrying covers the transient case; the error
 * text says what to do when it is not transient.
 */
async function fetchWithRetry(url, headers, timeoutMs, attempts = 3) {
  const host = new URL(url).host;
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
      if (response.ok) return response;
      const fatal = !RETRY_STATUSES.has(response.status);
      const hint = response.status === 403
        ? " The CFTC domain refuses some networks at the edge (403 on every path, including its portal home). Try another network, or reuse a cache from a run that worked."
        : "";
      lastError = new Error(`${host} ${response.status} ${response.statusText}.${hint}`);
      if (fatal || attempt === attempts) throw lastError;
    } catch (error) {
      if (error === lastError) throw error;
      lastError = error?.name === "TimeoutError" || error?.name === "AbortError"
        ? new Error(`${host} timed out after ${timeoutMs}ms`)
        : error;
      if (attempt === attempts) break;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
    process.stdout.write(`\nRetrying ${host} after ${lastError?.message ?? "failure"} (attempt ${attempt + 1}/${attempts})`);
  }
  throw lastError ?? new Error(`${host} request failed`);
}

async function loadCotRows(codes, refresh) {
  const cacheName = `cot-${codes.length}-${[...codes].sort().join("_").slice(0, 40)}.json`;
  if (!refresh) {
    const cached = await readCache(cacheName);
    if (cached?.rows?.length) {
      console.log(`COT: ${cached.rows.length.toLocaleString()} rows from cache (${cached.fetchedAt})`);
      return cached.rows;
    }
  }

  const rows = [];
  try {
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const url = new URL(CFTC_URL);
      url.searchParams.set("$select", [
        "cftc_contract_market_code",
        "report_date_as_yyyy_mm_dd",
        "open_interest_all",
        "noncomm_positions_long_all",
        "noncomm_positions_short_all",
        "noncomm_postions_spread_all",
        "comm_positions_long_all",
        "comm_positions_short_all",
        "nonrept_positions_long_all",
        "nonrept_positions_short_all",
        "change_in_open_interest_all",
        "change_in_noncomm_long_all",
        "change_in_noncomm_short_all",
        "change_in_comm_long_all",
        "change_in_comm_short_all",
        "change_in_nonrept_long_all",
        "change_in_nonrept_short_all",
      ].join(","));
      url.searchParams.set("$where", `cftc_contract_market_code in (${codes.map((code) => `'${code}'`).join(",")})`);
      url.searchParams.set("$order", "report_date_as_yyyy_mm_dd ASC");
      url.searchParams.set("$limit", String(PAGE_SIZE));
      url.searchParams.set("$offset", String(offset));

      const response = await fetchWithRetry(url, { Accept: "application/json", "User-Agent": "OakLedger-backtest/1.0" }, 120_000);
      const page = await response.json();
      if (!Array.isArray(page)) throw new Error("CFTC returned something other than a JSON array");
      rows.push(...page);
      process.stdout.write(`\rCOT: ${rows.length.toLocaleString()} rows fetched`);
      if (page.length < PAGE_SIZE) break;
      if (offset > 20 * PAGE_SIZE) throw new Error("CFTC pagination did not terminate");
    }
  } catch (error) {
    const cached = await readCache(cacheName);
    if (cached?.rows?.length) {
      console.log(`\nFetch failed (${error.message}); using ${cached.rows.length.toLocaleString()} cached rows from ${cached.fetchedAt} instead.`);
      return cached.rows;
    }
    throw new Error(`${error.message}\nNo cache at ${join(CACHE_DIR, cacheName)} yet, so there is nothing to fall back on.`);
  }
  process.stdout.write("\n");
  if (rows.length === 0) throw new Error("CFTC returned no rows for these contract codes");

  const newest = rows.reduce((latest, row) => {
    const date = String(row.report_date_as_yyyy_mm_dd).slice(0, 10);
    return date > latest ? date : latest;
  }, "");
  const ageDays = (Date.now() - new Date(`${newest}T00:00:00Z`).getTime()) / 86_400_000;
  if (ageDays > 45) console.warn(`Warning: newest CFTC print is ${newest} (${Math.round(ageDays)} days old).`);

  if (rows.length > PAGE_SIZE) {
    console.log(`Note: full history is ${rows.length.toLocaleString()} rows. The live app caps its query at ${PAGE_SIZE.toLocaleString()} (cftc.server.ts), so its in-app percentiles use less history than this backtest.`);
  }

  await writeCache(cacheName, { fetchedAt: new Date().toISOString(), rows });
  return rows;
}

async function loadWeeklyCloses(symbol, refresh) {
  const cacheName = `price-${symbol.replace(/[^A-Za-z0-9]/g, "_")}.json`;
  if (!refresh) {
    const cached = await readCache(cacheName);
    if (cached?.bars?.length) return cached.bars;
  }
  const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`);
  url.searchParams.set("period1", String(Math.floor(new Date(`${PRICE_START}T00:00:00Z`).getTime() / 1000)));
  url.searchParams.set("period2", String(Math.floor(Date.now() / 1000)));
  url.searchParams.set("interval", "1wk");
  const response = await fetchWithRetry(url, { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; OakLedger-backtest/1.0)" }, 30_000);
  const json = await response.json();
  const result = json.chart?.result?.[0];
  const timestamps = result?.timestamp ?? [];
  const closes = result?.indicators?.quote?.[0]?.close ?? [];
  const bars = [];
  for (let index = 0; index < timestamps.length; index += 1) {
    const close = closes[index];
    if (typeof close !== "number" || !Number.isFinite(close) || close <= 0) continue;
    bars.push({ date: new Date(timestamps[index] * 1000).toISOString().slice(0, 10), close });
  }
  if (bars.length === 0) throw new Error("no weekly closes in the Yahoo payload");
  bars.sort((left, right) => left.date.localeCompare(right.date));
  await writeCache(cacheName, { symbol, fetchedAt: new Date().toISOString(), bars });
  return bars;
}

function mean(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function tStatistic(values) {
  if (values.length < 3) return null;
  const deviation = stdev(values);
  if (deviation === 0) return null;
  return mean(values) / (deviation / Math.sqrt(values.length));
}

/** Welch's t for two independent samples of signed returns. */
function differenceT(left, right) {
  if (left.length < 3 || right.length < 3) return null;
  const standardError = Math.sqrt((stdev(left) ** 2) / left.length + (stdev(right) ** 2) / right.length);
  if (standardError === 0) return null;
  return (mean(left) - mean(right)) / standardError;
}

/**
 * Non-overlapping outcomes for a bucket: hit rate, mean signed return (pp) and t
 * for directional rows, plus the raw move for every row including balanced.
 */
function outcomeStats(rows, horizon) {
  const independent = independentRows(rows, horizon);
  const all = independent.map((row) => outcomeOf(row, horizon)).filter((outcome) => outcome !== null);
  const directional = independent
    .filter((row) => row.direction !== 0)
    .map((row) => outcomeOf(row, horizon))
    .filter((outcome) => outcome !== null)
    .map((outcome) => outcome.signed * 100);
  return {
    samples: directional.length,
    hitRate: directional.length ? (directional.filter((value) => value > 0).length / directional.length) * 100 : 0,
    mean: mean(directional),
    t: tStatistic(directional),
    values: directional,
    rawSamples: all.length,
    rawMean: mean(all.map((outcome) => outcome.raw * 100)),
  };
}

function verdictFor(t, samples) {
  if (samples < MIN_SAMPLES) return `insufficient (n=${samples})`;
  if (t == null) return "inconclusive";
  if (Math.abs(t) < Z_95) return "no edge";
  return t > 0 ? "evidence" : "contradicted";
}

function formatNumber(value, digits = 2) {
  if (value == null || !Number.isFinite(value)) return "—";
  return value.toFixed(digits);
}

function formatSigned(value, digits = 2) {
  if (value == null || !Number.isFinite(value)) return "—";
  const text = value.toFixed(digits);
  return value > 0 ? `+${text}` : text;
}

function table(headers, rows) {
  const widths = headers.map((header, column) => Math.max(header.length, ...rows.map((row) => String(row[column] ?? "").length)));
  const line = (cells) => cells.map((cell, column) => String(cell).padEnd(widths[column])).join("  ");
  return [line(headers), widths.map((width) => "-".repeat(width)).join("  "), ...rows.map(line)].join("\n");
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    usage();
    return;
  }

  const selected = options.symbols.length
    ? INSTRUMENTS.filter((instrument) => options.symbols.includes(instrument.symbol))
    : INSTRUMENTS;
  if (selected.length === 0) throw new Error(`--symbols matched nothing; try ${INSTRUMENTS.map((instrument) => instrument.symbol).join(",")}`);

  console.log(`Backtest: ${selected.length} instruments, horizons ${DEFAULT_HORIZONS.join("/")} weeks, primary ${options.horizon}w, min history ${options.minHistory} reports, ${options.window ? `trailing ${options.window}` : "expanding"} percentiles`);
  console.log("Entry: first weekly close on or after the Friday release (report Tuesday + 3 days).");
  if (options.start) console.log(`Start: ${options.start}`);
  if (options.end) console.log(`End: ${options.end}`);
  console.log("");

  const cotRows = await loadCotRows(selected.map((instrument) => instrument.code), options.refresh);
  const byCode = new Map();
  for (const row of cotRows) {
    const code = String(row.cftc_contract_market_code);
    if (!byCode.has(code)) byCode.set(code, []);
    byCode.get(code).push(row);
  }

  const results = [];
  for (const instrument of selected) {
    const rows = byCode.get(instrument.code) ?? [];
    if (rows.length < options.minHistory + 8) {
      console.warn(`${instrument.symbol}: only ${rows.length} CFTC rows, skipped`);
      continue;
    }
    let bars;
    try {
      bars = await loadWeeklyCloses(instrument.priceSymbol, options.refresh);
    } catch (error) {
      console.warn(`${instrument.symbol}: price history unavailable (${error.message}), skipped`);
      continue;
    }

    const prints = weeklyPrints(rows);
    const raw = buildBacktestRows(prints, bars, {
      horizons: [...DEFAULT_HORIZONS],
      minHistory: options.minHistory,
      window: options.window || undefined,
      start: options.start || undefined,
      end: options.end || undefined,
    });
    if (raw.length === 0) {
      console.warn(`${instrument.symbol}: no overlapping COT and price history, skipped`);
      continue;
    }

    // `raw` keeps the futures direction; `final` is the quote the app displays,
    // which is inverted for USDxxx pairs.
    const final = raw.map((row) => ({ ...row, direction: instrument.invert ? -row.direction : row.direction }));
    results.push({ instrument, raw, final });
  }

  if (results.length === 0) throw new Error("nothing to report: no instrument had both COT and price history");

  const primary = options.horizon;
  const allFinal = results.flatMap((result) => result.final);

  const coverage = results.map(({ instrument, final }) => ({
    market: instrument.symbol,
    pair: instrument.pair,
    price: instrument.priceSymbol,
    reports: final.length,
    independent: independentRows(final, primary).filter((row) => row.direction !== 0).length,
    first: final[0]?.date ?? "",
    last: final.at(-1)?.date ?? "",
  }));

  const stanceStats = Object.fromEntries(STANCES.map((stance) => [stance, outcomeStats(allFinal.filter((row) => row.stance === stance), primary)]));
  const stanceByHorizon = Object.fromEntries(STANCES.map((stance) => [
    stance,
    Object.fromEntries(DEFAULT_HORIZONS.map((horizon) => [horizon, outcomeStats(allFinal.filter((row) => row.stance === stance), horizon)])),
  ]));

  const h1 = outcomeStats(allFinal, primary);
  const h1P = 2 * positiveEdgeP(Math.abs(h1.t ?? 0));

  const strongValues = [...stanceStats["strong-bid"].values, ...stanceStats["strong-offer"].values];
  const weakValues = [...stanceStats.bid.values, ...stanceStats.offer.values];
  const h2 = { strong: mean(strongValues), strongSamples: strongValues.length, weak: mean(weakValues), weakSamples: weakValues.length, t: differenceT(strongValues, weakValues) };

  const directionalRows = allFinal.filter((row) => row.direction !== 0);
  const confluenceStats = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((score) => [score, outcomeStats(directionalRows.filter((row) => row.confluence === score), primary)]));
  const highValues = outcomeStats(directionalRows.filter((row) => row.confluence >= 5), primary).values;
  const lowValues = outcomeStats(directionalRows.filter((row) => row.confluence <= 2), primary).values;
  const h3 = { high: mean(highValues), highSamples: highValues.length, low: mean(lowValues), lowSamples: lowValues.length, t: differenceT(highValues, lowValues) };

  const signalStats = Object.fromEntries(SIGNALS.map((label) => [label, outcomeStats(allFinal.filter((row) => row.signal === label), primary)]));
  const aligned = signalStats["COT context aligned"].values;
  const others = [...signalStats["COT context conflicted"].values, ...signalStats["Insufficient confirmation"].values];
  const h4 = { aligned: mean(aligned), alignedSamples: aligned.length, others: mean(others), otherSamples: others.length, t: differenceT(aligned, others) };

  const invertedCheck = results
    .filter((result) => result.instrument.invert)
    .map((result) => {
      const straight = independentRows(result.raw, primary).filter((row) => row.direction !== 0).map((row) => signedPercent(row, primary)).filter((value) => value != null);
      const flipped = independentRows(result.final, primary).filter((row) => row.direction !== 0).map((row) => signedPercent(row, primary)).filter((value) => value != null);
      return { market: result.instrument.symbol, straight: mean(straight), flipped: mean(flipped), samples: flipped.length };
    });

  const perMarket = results.map((result) => ({
    market: result.instrument.symbol,
    stances: Object.fromEntries(STANCES.map((stance) => [stance, outcomeStats(result.final.filter((row) => row.stance === stance), primary)])),
  }));

  const lines = [];
  lines.push("COT TERMINAL BACKTEST");
  lines.push(`Generated ${new Date().toISOString()}`);
  lines.push("Signal: the app's stance, rebuilt point in time from the reports visible before each Friday release.");
  lines.push(`Entry: first weekly close on/after the release. Horizons: ${DEFAULT_HORIZONS.join(", ")} weeks. Primary: ${primary} weeks.`);
  lines.push("Signed return = stance direction (bid +1 / offer -1) x price move, in percentage points. Balanced rows are excluded from directional stats.");
  lines.push(options.window ? `Percentiles use a trailing ${options.window}-report window.` : "Percentiles use all history visible at each report (the app's own basis).");
  lines.push("");
  lines.push("1. COVERAGE");
  lines.push(table(["Market", "Pair", "Price series", "Reports", "Independent", "First", "Last"], coverage.map((row) => [row.market, row.pair, row.price, row.reports, row.independent, row.first, row.last])));
  lines.push("");
  lines.push(`2. STANCE OUTCOMES AT ${primary} WEEKS (non-overlapping samples)`);
  lines.push(table(
    ["Stance", "Samples", "Hit rate", "Mean signed", "t", "Verdict"],
    STANCES.map((stance) => {
      const stats = stanceStats[stance];
      return [stance, stats.samples, `${formatNumber(stats.hitRate, 1)}%`, formatSigned(stats.mean), formatSigned(stats.t), stance === "balanced" ? "n/a" : verdictFor(stats.t, stats.samples)];
    }),
  ));
  if (stanceStats.balanced.rawSamples > 0) {
    lines.push(`Balanced weeks moved ${formatSigned(stanceStats.balanced.rawMean)}% on average over ${stanceStats.balanced.rawSamples} independent samples: the drift a directional stance has to beat.`);
  }
  lines.push("");
  lines.push("3. EVERY HORIZON (non-overlapping per horizon)");
  lines.push(table(
    ["Stance", ...DEFAULT_HORIZONS.flatMap((horizon) => [`${horizon}w n`, `${horizon}w hit`, `${horizon}w mean`])],
    STANCES.map((stance) => [stance, ...DEFAULT_HORIZONS.flatMap((horizon) => {
      const stats = stanceByHorizon[stance][horizon];
      return [stats.samples, `${formatNumber(stats.hitRate, 0)}%`, formatSigned(stats.mean)];
    })]),
  ));
  lines.push("");
  lines.push("4. HYPOTHESES");
  lines.push(`H1  A directional stance predicts the next ${primary} weeks.`);
  lines.push(`    n=${h1.samples}, hit rate ${formatNumber(h1.hitRate, 1)}%, mean signed ${formatSigned(h1.mean)} pp, t=${formatSigned(h1.t)}, two-sided p=${formatNumber(h1P, 3)}`);
  lines.push(`    Verdict: ${verdictFor(h1.t, h1.samples)}`);
  lines.push("H2  Strong bid/offer beats plain bid/offer.");
  lines.push(`    strong ${formatSigned(h2.strong)} pp (n=${h2.strongSamples}) vs bid/offer ${formatSigned(h2.weak)} pp (n=${h2.weakSamples}); t=${formatSigned(h2.t)}`);
  lines.push(`    Verdict: ${h2.strongSamples < MIN_SAMPLES || h2.weakSamples < MIN_SAMPLES ? "insufficient samples" : h2.t != null && h2.t > Z_95 ? "evidence" : "no edge"}`);
  lines.push("H3  The app's confluence score orders outcomes.");
  lines.push(table(["Confluence", "Samples", "Hit rate", "Mean signed", "t"], [0, 1, 2, 3, 4, 5, 6].map((score) => {
    const stats = confluenceStats[score];
    return [score, stats.samples, `${formatNumber(stats.hitRate, 0)}%`, formatSigned(stats.mean), formatSigned(stats.t)];
  })));
  lines.push(`    High (5-6) ${formatSigned(h3.high)} pp (n=${h3.highSamples}) vs low (0-2) ${formatSigned(h3.low)} pp (n=${h3.lowSamples}); t=${formatSigned(h3.t)}`);
  lines.push(`    Verdict: ${h3.highSamples < MIN_SAMPLES || h3.lowSamples < MIN_SAMPLES ? "insufficient samples" : h3.t != null && h3.t > Z_95 ? "evidence" : "no edge"}`);
  lines.push('H4  The app\'s "COT context aligned" label beats the other two.');
  lines.push(table(["Label", "Samples", "Hit rate", "Mean signed", "t"], SIGNALS.map((label) => {
    const stats = signalStats[label];
    return [label, stats.samples, `${formatNumber(stats.hitRate, 0)}%`, formatSigned(stats.mean), formatSigned(stats.t)];
  })));
  lines.push(`    aligned ${formatSigned(h4.aligned)} pp (n=${h4.alignedSamples}) vs others ${formatSigned(h4.others)} pp (n=${h4.otherSamples}); t=${formatSigned(h4.t)}`);
  lines.push(`    Verdict: ${h4.alignedSamples < MIN_SAMPLES || h4.otherSamples < MIN_SAMPLES ? "insufficient samples" : h4.t != null && h4.t > Z_95 ? "evidence" : "no edge"}`);
  lines.push("");
  lines.push("5. INVERTED QUOTES (USDxxx pairs)");
  if (invertedCheck.length === 0) lines.push("No inverted instrument in this run.");
  else {
    lines.push("straight = futures direction, flipped = quoted-pair direction (what the app displays and what this run reports).");
    lines.push(table(["Market", "Futures direction", "Quoted-pair direction", "Samples"], invertedCheck.map((row) => [row.market, formatSigned(row.straight), formatSigned(row.flipped), row.samples])));
  }
  lines.push("");
  lines.push("6. PER MARKET");
  lines.push(table(["Market", ...STANCES.flatMap((stance) => [`${stance} n`, `${stance} mean`])], perMarket.map((row) => [
    row.market,
    ...STANCES.flatMap((stance) => {
      const stats = row.stances[stance];
      return [stats.samples, formatSigned(stats.mean)];
    }),
  ])));
  lines.push("");
  lines.push("7. WHAT THIS DOES NOT TEST");
  lines.push("- Execution: weekly closes only. No stops, targets, slippage, commission, spread or futures roll.");
  lines.push("- The zone, trendline and price-action reads need intraday bars and trader-mapped zones, which were never recorded.");
  lines.push("- The app is descriptive by design: it says WAIT and asks for price confirmation, so a flat result limits COT positioning, not the code.");
  lines.push("- Price proxies: continuous futures and spot FX from Yahoo. Long-horizon numbers inherit roll and proxy noise.");

  console.log("");
  console.log(lines.join("\n"));

  const strip = (stats) => ({ samples: stats.samples, hitRate: stats.hitRate, mean: stats.mean, t: stats.t, rawSamples: stats.rawSamples, rawMean: stats.rawMean });
  const payload = {
    generatedAt: new Date().toISOString(),
    options: { ...options, horizons: DEFAULT_HORIZONS },
    coverage,
    stanceStats: Object.fromEntries(STANCES.map((stance) => [stance, strip(stanceStats[stance])])),
    stanceByHorizon: Object.fromEntries(STANCES.map((stance) => [stance, Object.fromEntries(DEFAULT_HORIZONS.map((horizon) => [horizon, strip(stanceByHorizon[stance][horizon])]))])),
    hypotheses: {
      h1: { ...strip(h1), twoSidedP: h1P },
      h2,
      h3,
      h4,
      confluence: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((score) => [score, strip(confluenceStats[score])])),
      signals: Object.fromEntries(SIGNALS.map((label) => [label, strip(signalStats[label])])),
    },
    invertedCheck,
    perMarket: perMarket.map((row) => ({ market: row.market, stances: Object.fromEntries(STANCES.map((stance) => [stance, strip(row.stances[stance])])) })),
    pool: { rows: allFinal.length, independent: h1.samples },
  };
  const jsonPath = options.json || join(REPORT_DIR, "latest.json");
  await mkdir(dirname(jsonPath), { recursive: true });
  await writeFile(jsonPath, JSON.stringify(payload, null, 2));
  if (!options.json) {
    await writeFile(join(REPORT_DIR, `backtest-${new Date().toISOString().replace(/[:.]/g, "-")}.json`), JSON.stringify(payload, null, 2));
  }
  console.log(`\nJSON: ${jsonPath}`);

  if (options.csv) {
    const csv = [[
      "market", "pair", "report", "released", "stance", "direction", "score", "woIndex", "confluence", "signal",
      ...DEFAULT_HORIZONS.map((horizon) => `return_${horizon}w`),
      ...DEFAULT_HORIZONS.map((horizon) => `signed_${horizon}w`),
    ].join(",")];
    for (const { instrument, final } of results) {
      for (const row of final) {
        csv.push([
          instrument.symbol,
          instrument.pair,
          row.date,
          row.released,
          row.stance,
          row.direction,
          row.score,
          formatNumber(row.woIndex, 2),
          row.confluence,
          `"${row.signal}"`,
          ...DEFAULT_HORIZONS.map((horizon) => row.rawReturns[horizon] == null ? "" : (row.rawReturns[horizon] * 100).toFixed(4)),
          ...DEFAULT_HORIZONS.map((horizon) => {
            const signed = signedPercent(row, horizon);
            return signed == null ? "" : signed.toFixed(4);
          }),
        ].join(","));
      }
    }
    await mkdir(dirname(options.csv), { recursive: true });
    await writeFile(options.csv, csv.join("\n"));
    console.log(`CSV: ${options.csv}`);
  }
}

main().catch((error) => {
  console.error(`\nBacktest failed: ${error.message}`);
  process.exitCode = 1;
});
