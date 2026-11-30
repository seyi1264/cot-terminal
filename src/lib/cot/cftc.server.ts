import { INSTRUMENTS } from "./instruments";
import { analyzeBoard, lagNote } from "./white-oak";
import type { CotBoard, CotRawRow } from "./types";
// The packed snapshot is a multi-megabyte asset: take its URL instead of its
// contents so neither the type-checker nor the client bundle has to carry it.
import bundledSnapshotUrl from "../../data/cot-fallback.json?url";

const LEGACY_CFTC_URL = "https://publicreporting.cftc.gov/resource/6dca-aqww.json";
const SELECT = [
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
].join(",");

const LOOKBACK_START = "1986-01-01";
/** The full-history window is larger than one Socrata page, so read a few. */
const PAGE_SIZE = 50_000;
const MAX_PAGES = 3;
/** How long a successful live board is reused before the next load refetches. */
const BOARD_TTL_MS = 5 * 60_000;
/** A last-good board older than this is replaced by the bundled snapshot. */
const CACHE_TTL_MS = 7 * 86_400_000;
const FETCH_TIMEOUT_MS = 12_000;

function num(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function coerceRows(raw: unknown[]): CotRawRow[] {
  return raw.map((item) => {
    const row = item as Record<string, unknown>;
    return {
      cftc_contract_market_code: String(row.cftc_contract_market_code ?? ""),
      report_date_as_yyyy_mm_dd: String(row.report_date_as_yyyy_mm_dd ?? "").slice(0, 10),
      open_interest_all: num(row.open_interest_all),
      noncomm_positions_long_all: num(row.noncomm_positions_long_all),
      noncomm_positions_short_all: num(row.noncomm_positions_short_all),
      noncomm_postions_spread_all: num(row.noncomm_postions_spread_all),
      comm_positions_long_all: num(row.comm_positions_long_all),
      comm_positions_short_all: num(row.comm_positions_short_all),
      nonrept_positions_long_all: num(row.nonrept_positions_long_all),
      nonrept_positions_short_all: num(row.nonrept_positions_short_all),
      change_in_open_interest_all: num(row.change_in_open_interest_all),
      change_in_noncomm_long_all: num(row.change_in_noncomm_long_all),
      change_in_noncomm_short_all: num(row.change_in_noncomm_short_all),
      change_in_comm_long_all: num(row.change_in_comm_long_all),
      change_in_comm_short_all: num(row.change_in_comm_short_all),
      change_in_nonrept_long_all: num(row.change_in_nonrept_long_all),
      change_in_nonrept_short_all: num(row.change_in_nonrept_short_all),
    };
  });
}

function boardFromRows(rows: CotRawRow[], source: CotBoard["source"]): CotBoard | null {
  const instruments = analyzeBoard(rows);
  if (!instruments.length) return null;
  const asOf = instruments.reduce((latest, row) => (row.asOf > latest ? row.asOf : latest), "");
  return {
    asOf,
    fetchedAt: new Date().toISOString(),
    source,
    lagNote: lagNote(asOf || "the latest Tuesday"),
    instruments,
  };
}

let bundledCache: CotBoard | null | undefined;

/**
 * The snapshot committed by `scripts/pack-cot-fallback.mjs`. It is the only
 * source that cannot fail, so the terminal keeps showing real positioning when
 * the CFTC endpoint refuses the request or is slow.
 */
async function bundledBoard(): Promise<CotBoard | null> {
  if (bundledCache !== undefined) return bundledCache;
  try {
    const response = await fetch(bundledSnapshotUrl);
    if (!response.ok) throw new Error(`snapshot ${response.status}`);
    const snapshot = (await response.json()) as { keys?: unknown; rows?: unknown };
    if (!Array.isArray(snapshot.keys) || !Array.isArray(snapshot.rows)) throw new Error("snapshot shape");
    const keys = snapshot.keys.map(String);
    const rows = coerceRows(
      snapshot.rows.map((values) => {
        const record: Record<string, unknown> = {};
        if (!Array.isArray(values)) return record;
        keys.forEach((key, index) => {
          record[key] = values[index];
        });
        return record;
      }),
    ).filter((row) => row.cftc_contract_market_code && row.report_date_as_yyyy_mm_dd.length === 10);
    const board = boardFromRows(rows, "bundled");
    if (board) {
      board.lagNote = `Bundled CFTC snapshot, newest print ${board.asOf} (Tuesday). The live feed could not be reached, and CFTC publishes the following Friday — a standing three-day lag.`;
    }
    bundledCache = board;
    return board;
  } catch (error) {
    console.error("[cot] bundled snapshot unreadable", error);
    bundledCache = null;
    return null;
  }
}

async function requestPage(where: string, offset: number): Promise<unknown[]> {
  const url = new URL(LEGACY_CFTC_URL);
  url.searchParams.set("$select", SELECT);
  url.searchParams.set("$where", where);
  url.searchParams.set("$order", "report_date_as_yyyy_mm_dd DESC");
  url.searchParams.set("$limit", String(PAGE_SIZE));
  if (offset > 0) url.searchParams.set("$offset", String(offset));

  const response = await fetch(url.toString(), {
    headers: {
      Accept: "application/json",
      "User-Agent": "OakLedger/1.0 (institutional COT terminal)",
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`CFTC ${response.status}`);
  const json: unknown = await response.json();
  if (!Array.isArray(json)) throw new Error("CFTC payload was not an array");
  return json;
}

/** Every page of a query, so the oldest history the percentiles need is included. */
async function fetchRows(where: string, minimumRows: number): Promise<CotRawRow[]> {
  const raw: unknown[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const batch = await requestPage(where, page * PAGE_SIZE);
    raw.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  if (raw.length < minimumRows) throw new Error("CFTC payload too small");
  return coerceRows(raw);
}

async function fetchLive(): Promise<CotRawRow[]> {
  const codes = INSTRUMENTS.map((instrument) => `'${instrument.code}'`).join(",");
  const where = `cftc_contract_market_code in (${codes}) AND report_date_as_yyyy_mm_dd >= '${LOOKBACK_START}'`;
  return fetchRows(where, 100);
}

let cached: { board: CotBoard; at: number } | null = null;

function lastGoodBoard(): CotBoard | null {
  if (!cached || Date.now() - cached.at > CACHE_TTL_MS) return null;
  const fetched = new Date(cached.at).toISOString().slice(0, 16).replace("T", " ");
  return {
    ...cached.board,
    source: "cache",
    lagNote: `${cached.board.lagNote} The live feed did not answer; this is the last successful fetch (${fetched} UTC).`,
  };
}

/**
 * The board for the terminal: live when the CFTC answers, the last successful
 * board while it is recent, and the bundled snapshot otherwise. It no longer
 * returns an empty board, which is what used to leave the page with no
 * instruments at all.
 */
export async function loadBoard(force = false): Promise<CotBoard> {
  if (!force && cached && Date.now() - cached.at < BOARD_TTL_MS) return cached.board;
  try {
    const board = boardFromRows(await fetchLive(), "live");
    if (!board) throw new Error("no instruments scored from the live payload");
    cached = { board, at: Date.now() };
    return board;
  } catch (error) {
    console.error("[cot] live CFTC fetch failed", error);
    const stale = lastGoodBoard();
    if (stale) return stale;
    const bundled = await bundledBoard();
    if (bundled) return bundled;
    return {
      asOf: "",
      fetchedAt: new Date().toISOString(),
      source: "unavailable",
      lagNote: "Live CFTC data is unavailable and the bundled snapshot could not be read. Check the deployment.",
      instruments: [],
    };
  }
}

/** Live data only, for jobs that must not act on a cached or bundled print. */
export async function loadLiveBoard(): Promise<CotBoard | null> {
  try {
    const board = boardFromRows(await fetchLive(), "live");
    if (!board) return null;
    cached = { board, at: Date.now() };
    return board;
  } catch (error) {
    console.error("[cot] live CFTC fetch failed", error);
    return null;
  }
}

export async function loadInstrumentHistory(code: string): Promise<CotRawRow[]> {
  if (!INSTRUMENTS.some((instrument) => instrument.code === code)) {
    throw new Error("Unknown CFTC instrument code");
  }
  const where = `cftc_contract_market_code = '${code}' AND report_date_as_yyyy_mm_dd >= '${LOOKBACK_START}'`;
  return fetchRows(where, 8);
}
