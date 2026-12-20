import { biasInPairQuote, INSTRUMENTS, stanceInPairQuote, USD_BASE_PAIRS } from "./instruments.ts";
import { formatContracts, formatSigned, stanceLabel } from "./format.ts";
import type {
  CotRawRow,
  FlowKind,
  FlowReading,
  GroupPrint,
  GroupSnapshot,
  InstrumentReport,
  SeriesPoint,
  Stance,
  ThesisStatus,
  TriggerLogic,
  TraderGroup,
  WeeklyPrint,
} from "./types.ts";

const AVG_WINDOW = 13;
const FLOW_EPS = 80;

/**
 * Distribution / top-risk is a read of the two reportable books only: the
 * commercial book short at the low end of its range while the institutions are
 * long at the high end. Retail is a separate sentiment tool in his material, so
 * it is not part of this test.
 */
export function isDistributionSetup(
  woDiff: number,
  nc: GroupSnapshot,
  comm: GroupSnapshot,
): boolean {
  return comm.net < 0 && nc.net > 0 && woDiff > 0 && comm.index <= 35 && nc.index >= 65;
}

export function hasCommercialExitContext(
  comm: Pick<GroupSnapshot, "net" | "dNet">,
  woDiff: number,
  oiChange: number,
  series: Array<Pick<SeriesPoint, "w">>,
): boolean {
  const latestWo = series.at(-1)?.w ?? woDiff;
  const recentPositioningPeak = Math.max(...series.slice(-13, -1).map((point) => point.w));
  return comm.net < 0 && comm.dNet > 0 && latestWo < recentPositioningPeak && oiChange < 0;
}

function num(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function dateOnly(value: string): string {
  return value.slice(0, 10);
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function cotIndex(current: number, window: number[]): number {
  if (window.length === 0) return 50;
  let min = window[0]!;
  let max = window[0]!;
  for (const v of window) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (max === min) return 50;
  return ((current - min) / (max - min)) * 100;
}

export type OIContextInput = {
  oiChange: number;
  cotPeriodPriceChange?: number | null;
  commercialNet: number;
  woDiff: number;
};

export type OIContextRead = {
  label: string;
  tone: "strong-bid" | "bid" | "cautious" | "offer" | "strong-offer" | "neutral";
};

export function interpretOpenInterestContext({
  oiChange,
  cotPeriodPriceChange,
  commercialNet,
  woDiff,
}: OIContextInput): OIContextRead {
  if (cotPeriodPriceChange == null || !Number.isFinite(cotPeriodPriceChange)) {
    return {
      label: "Open interest changed, but price confirmation is unavailable; do not infer trend participation from positioning alone.",
      tone: "neutral",
    };
  }

  const priceUp = cotPeriodPriceChange > 0;
  const priceDown = cotPeriodPriceChange < 0;

  if (oiChange > 0 && priceUp) {
    const strong = commercialNet < 0 && woDiff > 0;
    return {
      label: strong
        ? "Rising OI with a price rise over the COT reporting interval supports trend participation, but aggregate OI cannot prove which side initiated positions."
        : "Rising OI with a price rise over the COT reporting interval shows participation expanded alongside price; it does not identify which side initiated positions.",
      tone: strong ? "strong-bid" : "bid",
    };
  }

  if (oiChange < 0 && priceUp) {
    return {
      label: "Falling OI with a price rise over the COT reporting interval is consistent with short covering; it does not prove the move is only covering or predict a fade.",
      tone: "cautious",
    };
  }

  if (oiChange > 0 && priceDown) {
    return {
      label: "Rising OI with a price decline over the COT reporting interval shows participation expanded alongside the decline; aggregate OI cannot identify which side initiated positions.",
      tone: "strong-offer",
    };
  }

  if (oiChange < 0 && priceDown) {
    return {
      label: "Falling OI with a price decline over the COT reporting interval is consistent with liquidation; it does not establish that the downtrend is exhausted.",
      tone: "offer",
    };
  }

  return {
    label: "Open interest is not yet decisive; treat the move as a setup until price and participation line up.",
    tone: "neutral",
  };
}

/**
 * Price change over a COT reporting interval, using the last close on or before
 * each report date. Daily bars are stamped with trading days, so an exact match
 * on a Tuesday report date almost never exists and the read would collapse to
 * "price confirmation unavailable" every week.
 */
export function getCotPeriodPriceChange(
  candles: Array<{ date: string; close: number }>,
  previousCotDate: string | undefined,
  currentCotDate: string,
): number | null {
  if (!previousCotDate) return null;
  const sorted = [...candles]
    .filter((candle) => Number.isFinite(candle.close))
    .sort((left, right) => left.date.localeCompare(right.date));
  const closeOnOrBefore = (date: string): number | undefined => {
    let close: number | undefined;
    for (const candle of sorted) {
      if (candle.date.slice(0, 10) > date.slice(0, 10)) break;
      close = candle.close;
    }
    return close;
  };
  const previousClose = closeOnOrBefore(previousCotDate);
  const currentClose = closeOnOrBefore(currentCotDate);
  if (previousClose === undefined || currentClose === undefined) return null;
  return currentClose - previousClose;
}

export type RetailDivergenceInput = {
  retailNet: number;
  retailIndex: number;
  woDiff: number;
  stance: Stance;
  priceChange?: number;
};

export type RetailDivergenceRead = {
  label: string;
  tone: "warning" | "caution" | "neutral";
};

export function summarizeRetailDivergence({
  retailNet,
  retailIndex,
  woDiff,
  stance,
  priceChange = 0,
}: RetailDivergenceInput): RetailDivergenceRead {
  const aggressiveLong = retailNet > 0 && retailIndex >= 75 && woDiff < 0;
  const aggressiveShort = retailNet < 0 && retailIndex <= 25 && woDiff > 0;

  if (aggressiveLong) {
    return {
      label: "Retail is crowded long at a historical extreme while the combined COT view leans offered; this is a contrarian risk context, not proof of a handoff or a reversal.",
      tone: "warning",
    };
  }

  if (aggressiveShort) {
    return {
      label: priceChange > 0
        ? "Retail is crowded short at a historical extreme while the combined COT view leans bid and price is rising; this is a contrarian risk context, not proof of absorption or reversal."
        : "Retail is crowded short at a historical extreme while the combined COT view leans bid; this is a contrarian risk context, not proof of absorption or reversal.",
      tone: "warning",
    };
  }

  if (stance === "bid" && retailNet < 0) {
    return {
      label: "Retail is positioned against the bid; note the divergence as context, but it is not a standalone absorption or distribution signal.",
      tone: "caution",
    };
  }

  if (stance === "offer" && retailNet > 0) {
    return {
      label: "Retail is positioned against the offer; note the divergence as context, but it is not a standalone absorption or accumulation signal.",
      tone: "caution",
    };
  }

  return {
    label: "Retail is not showing a directionally aligned extreme against the combined COT view; keep the position in context, not in isolation.",
    tone: "neutral",
  };
}

function isRetailExtremeAgainstWo(retailNet: number, retailIndex: number, woDiff: number): boolean {
  return (retailNet > 0 && retailIndex >= 75 && woDiff < 0)
    || (retailNet < 0 && retailIndex <= 25 && woDiff > 0);
}

function classifyFlow(
  dLong: number,
  dShort: number,
  dNet: number,
  net: number,
  group: TraderGroup,
): FlowReading {
  const mag = Math.max(Math.abs(dLong), Math.abs(dShort), Math.abs(dNet));
  if (mag < FLOW_EPS) {
    return labelFlow("unchanged", group);
  }
  if (dLong > FLOW_EPS && dShort > FLOW_EPS) {
    return labelFlow("two-way", group);
  }
  if (dLong < -FLOW_EPS && dShort < -FLOW_EPS) {
    return labelFlow("liquidation", group);
  }
  if (dNet > FLOW_EPS) {
    if (dLong > 0 && dShort <= FLOW_EPS) {
      return labelFlow(net >= 0 ? "accum-long" : "cover-short", group);
    }
    if (dShort < 0) return labelFlow("cover-short", group);
    return labelFlow("accum-long", group);
  }
  if (dNet < -FLOW_EPS) {
    if (dShort > 0 && dLong <= FLOW_EPS) {
      return labelFlow(net <= 0 ? "accum-short" : "fade-long", group);
    }
    if (dLong < 0) {
      return labelFlow(net > 0 ? "profit-long" : "accum-short", group);
    }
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
  const comm: Partial<Record<FlowKind, string>> = {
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
  const woLabel = group === "comm" ? (comm[kind] ?? label) : label;
  return { kind, label, woLabel };
}

function snapshot(
  prints: WeeklyPrint[],
  group: TraderGroup,
): GroupSnapshot {
  const latest = prints[prints.length - 1]!;
  const g = latest[group];
  const nets = prints.map((p) => p[group].net);
  const window = nets;
  const last13 = nets.slice(-AVG_WINDOW);
  const avg13 = mean(last13);
  const index = cotIndex(g.net, window);
  const minAll = Math.min(...window);
  const maxAll = Math.max(...window);
  const total = g.long + g.short;
  const oi = latest.oi || 1;
  return {
    long: g.long,
    short: g.short,
    spread: g.spread,
    net: g.net,
    total,
    pctOiLong: (g.long / oi) * 100,
    pctOiShort: (g.short / oi) * 100,
    dLong: g.dLong,
    dShort: g.dShort,
    dNet: g.dNet,
    index,
    avg13,
    vs13: g.net - avg13,
    minAll,
    maxAll,
    flow: classifyFlow(g.dLong, g.dShort, g.dNet, g.net, group),
  };
}

function rowsToPrints(rows: CotRawRow[]): WeeklyPrint[] {
  const sorted = [...rows].sort((a, b) =>
    dateOnly(a.report_date_as_yyyy_mm_dd).localeCompare(
      dateOnly(b.report_date_as_yyyy_mm_dd),
    ),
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
      date: dateOnly(row.report_date_as_yyyy_mm_dd),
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
 * The stance, scored on the institutional and commercial books only.
 *
 * Deliberately outside the score, because Kevin Araujo's public material never
 * makes them part of the COT call:
 *
 * - open interest: his report prints the book's own "total size" instead, so
 *   exchange OI changes come back as notes, never as points;
 * - retail (non-reportable): his retail input is a separate sentiment tool;
 * - commercial extremes: he calls an extreme fuel for profit taking, not a
 *   contrarian bid, so the commercial book confirms the institutional read
 *   instead of scoring against it;
 * - distribution / top-risk: two stretched books are his context, so the flag
 *   is reported and nothing is added to or taken from the score.
 *
 * An extreme is also a record first: banking a record high or low of the
 * institutional net replaces the old percentile-only tier.
 */
function scoreReading(
  woDiff: number,
  woIndex: number,
  nc: GroupSnapshot,
  comm: GroupSnapshot,
  retail: GroupSnapshot,
  oiChange: number,
): { score: number; stance: Stance; flags: string[] } {
  let score = 0;
  const flags: string[] = [];

  score += Math.sign(woDiff) * 2;

  const atRecordHigh = nc.net >= nc.maxAll && nc.net > nc.minAll;
  const atRecordLow = nc.net <= nc.minAll && nc.net < nc.maxAll;
  if (atRecordHigh) {
    score += 2;
    flags.push("Institutional net position is at its all-history high — his record extreme, which is fuel for profit taking rather than a reversal call");
  } else if (atRecordLow) {
    score -= 2;
    flags.push("Institutional net position is at its all-history low — his record extreme, which is fuel for short covering rather than a reversal call");
  } else if (woIndex >= 80) score += 2;
  else if (woIndex >= 65) score += 1;
  else if (woIndex <= 20) score -= 2;
  else if (woIndex <= 35) score -= 1;

  const distributionTop = isDistributionSetup(woDiff, nc, comm);
  if (distributionTop) {
    flags.push(
      "Commercial hedgers are short at a historical extreme while the institutions are long at one — his distribution / profit-taking context, which is fuel for the next move and not an entry",
    );
  }

  if (nc.flow.kind === "accum-long" || nc.flow.kind === "cover-short") score += 1;
  if (nc.flow.kind === "cover-short" && nc.index <= 30) {
    flags.push(
      "The institutions are covering shorts from an extreme — the rally may be relief-driven; require a weekly uptrend to form before treating it as a new trend",
    );
  }
  if (nc.flow.kind === "accum-short" || nc.flow.kind === "profit-long" || nc.flow.kind === "fade-long") score -= 1;
  if (nc.flow.kind === "profit-long" && nc.index >= 70) {
    flags.push("Profit taking: the institutions are cutting longs near an extreme, which is the story before the chart turns");
  }
  if (nc.flow.kind === "profit-short" && nc.index <= 30) {
    flags.push("Profit taking: the institutions are covering shorts near an extreme");
  }

  // The commercial book is inverse context, so it can confirm or counter the
  // institutional read by one point each; it never outweighs it.
  if (comm.net < 0 && nc.net > 0) score += 1;
  if (comm.net > 0 && nc.net < 0) score -= 1;

  if (nc.index >= 90 || nc.index <= 10 || comm.index >= 90 || comm.index <= 10) {
    flags.push("Extreme reading — all-history range, profit-taking risk");
  }
  if (oiChange !== 0) {
    flags.push("Open interest is shown as context only: his public method never scores the change in exchange open interest");
  }
  if (isRetailExtremeAgainstWo(retail.net, retail.index, woDiff)) {
    flags.push("Retail is crowded against the institutional book — a separate sentiment warning, not a COT signal");
  }

  score = Math.max(-10, Math.min(10, score));
  let stance: Stance = "balanced";
  if (score >= 6) stance = "strong-bid";
  else if (score >= 3) stance = "bid";
  else if (score <= -6) stance = "strong-offer";
  else if (score <= -3) stance = "offer";
  return { score, stance, flags };
}

function buildTradingSignal(
  pair: string,
  comm: GroupSnapshot,
  noncomm: GroupSnapshot,
  woDiff: number,
): InstrumentReport["tradingSignal"] {
  const distribution = isDistributionSetup(woDiff, noncomm, comm);
  // White Oak's own words: non-commercials are "the institutions", the largest
  // bankers and hedge funds; commercials are hedgers read as inverse context.
  const futuresInstitutional = noncomm.net > 0 && noncomm.dNet > 0
    ? "BULLISH"
    : noncomm.net < 0 && noncomm.dNet < 0
      ? "BEARISH"
      : "MIXED";
  const futuresCommercialHedge = comm.net < 0
    ? "BULLISH"
    : comm.net > 0
      ? "BEARISH"
      : "MIXED";
  const institutional = biasInPairQuote(pair, futuresInstitutional);
  const commercialHedge = biasInPairQuote(pair, futuresCommercialHedge);
  const aligned = institutional === commercialHedge && institutional !== "MIXED";
  const priceConfirmation = institutional === "BULLISH"
    ? "form a weekly uptrend or remove weekly supply"
    : institutional === "BEARISH"
      ? "form a weekly downtrend or remove weekly demand"
      : "form a weekly trend in the quoted-pair direction";
  return {
    action: "WAIT",
    label: aligned
      ? "COT context aligned"
      : institutional === "MIXED" || commercialHedge === "MIXED"
        ? "Insufficient confirmation"
        : "COT context conflicted",
    summary: distribution
      ? `Positioning is historically stretched and the book is turning. In White Oak's read that is profit-taking or distribution context, with the closing book as fuel for the next move rather than an entry. Wait for ${pair} price to confirm at a mapped zone.`
      : aligned
        ? `The institutional and hedging books align as ${institutional.toLowerCase()} for ${pair}, but White Oak still needs price to ${priceConfirmation} before entry.`
        : `The institutional book and the hedging book disagree for ${pair}, so the storyline is incomplete. Follow the sequence, then wait for price and a confirmed zone before entry.`,
    institutional,
    commercialHedge,
  };
}

function buildPositioningWarning(
  pair: string,
  stance: Stance,
  noncomm: GroupSnapshot,
  retail: GroupSnapshot,
  woIndex: number,
  oiChange: number,
): InstrumentReport["positioningWarning"] {
  const longExtreme = woIndex >= 80;
  const shortExtreme = woIndex <= 20;
  const retailLongCrowded = retail.net > 0 && retail.index >= 75;
  const retailShortCrowded = retail.net < 0 && retail.index <= 25;
  const longProfitTaking = noncomm.flow.kind === "profit-long" || noncomm.flow.kind === "fade-long";
  const shortCovering = noncomm.flow.kind === "cover-short";
  const pairStance = stanceInPairQuote(pair, stance);
  const pairDirection = stanceLabel(pairStance).toLowerCase();
  const pairMapping = USD_BASE_PAIRS.has(pair)
    ? `The ${pair.slice(3)} futures direction is reversed for ${pair}; its translated COT bias is ${pairDirection}.`
    : `The translated COT bias for ${pair} is ${pairDirection}.`;
  const priceGate = pairStance === "bid" || pairStance === "strong-bid"
    ? `Wait for a reaction at a mapped ${pair} demand zone before considering a long.`
    : pairStance === "offer" || pairStance === "strong-offer"
      ? `Wait for rejection at a mapped ${pair} supply zone before considering a short.`
      : `Wait for price to confirm at a mapped ${pair} supply or demand zone.`;

  if (longExtreme && (longProfitTaking || retailLongCrowded)) {
    return {
      level: "warning",
      title: "CFTC warning: institutional longs are stretched",
      summary: `The institutions are near the upper end of their historical positioning range${longProfitTaking ? " and taking profit on longs" : ""}${retailLongCrowded ? "; small traders are crowded long as well" : ""}${oiChange < 0 ? "; open interest is contracting, which is context only" : ""}. His read is profit-taking fuel, not a reversal. ${pairMapping} ${priceGate}`,
    };
  }

  if (shortExtreme && (shortCovering || retailShortCrowded)) {
    return {
      level: "warning",
      title: "CFTC warning: institutional shorts are stretched",
      summary: `The institutions are near the lower end of their historical positioning range${shortCovering ? " and covering shorts" : ""}${retailShortCrowded ? "; small traders are crowded short as well" : ""}${oiChange < 0 ? "; open interest is contracting, which is context only" : ""}. Treat any rally as unconfirmed relief until his weekly trend forms. ${pairMapping} ${priceGate}`,
    };
  }

  if (longExtreme || shortExtreme) {
    return {
      level: "watch",
      title: "CFTC positioning is at an extreme",
      summary: `The WO-difference percentile is ${woIndex.toFixed(0)}. An extreme is a record to watch and the fuel for profit taking, not a reversal entry. ${pairMapping} ${priceGate}`,
    };
  }

  return {
    level: "neutral",
    title: "No CFTC extreme warning",
    summary: `Positioning sits at the ${woIndex.toFixed(0)}th percentile of its own history. Follow the institutional direction. ${pairMapping} ${priceGate}`,
  };
}

function invertPairLanguage(pair: string, stance: Stance): string {
  const label = stanceLabel(stance).toLowerCase();
  if (USD_BASE_PAIRS.has(pair)) {
    if (stance === "bid" || stance === "strong-bid") {
      return `${pair} offer (futures bid the foreign currency)`;
    }
    if (stance === "offer" || stance === "strong-offer") {
      return `${pair} bid (futures offered the foreign currency)`;
    }
  }
  return `${pair} ${label}`;
}

function narrative(
  def: (typeof INSTRUMENTS)[number],
  nc: GroupSnapshot,
  comm: GroupSnapshot,
  retail: GroupSnapshot,
  woDiff: number,
  woIndex: number,
  stance: Stance,
  flags: string[],
): { headline: string; body: string } {
  const pairStance = stanceInPairQuote(def.pair, stance);
  const pairRead = invertPairLanguage(def.pair, stance);
  const priceConfirmation = pairStance === "bid" || pairStance === "strong-bid"
    ? "form a weekly uptrend or remove weekly supply"
    : pairStance === "offer" || pairStance === "strong-offer"
      ? "form a weekly downtrend or remove weekly demand"
      : "form a weekly trend in the quoted-pair direction";
  const headline =
    def.pair === def.symbol
      ? `${def.symbol} — ${stanceLabel(stance).toLowerCase()}`
      : `${def.symbol} — ${pairRead}`;
  const extreme =
    woIndex >= 80 ? "near the upper tail of its all-history COT range" :
    woIndex <= 20 ? "near the lower tail of its all-history COT range" :
    woIndex >= 65 ? "in the upper part of its all-history COT range" :
    woIndex <= 35 ? "in the lower part of its all-history COT range" :
    "mid-range — not an extreme";

  const distributionSetup = isDistributionSetup(woDiff, nc, comm)
      ? "Commercial hedgers are short at a historical extreme while the institutions are long at one: his distribution / top-risk context, where the closing book is fuel for the next move rather than a reversal call."
      : "This is not a distribution setup; the two reportable books are not both at an extreme.";

  const institutionalCycle =
    comm.net < 0 && nc.net > 0
      ? "The institutional cycle he describes is: trapped shorts, forced short covering, a trend flip, then expansion as the institutions add at the top of the move."
      : "The institutional cycle is still unfolding, and positioning alone does not say which part of it comes next.";

  const parts = [
    `In the ${def.symbol} futures COT book, non-commercials (his institutions) are net ${formatSigned(nc.net)} and ${nc.flow.label.toLowerCase()} this week (${formatSigned(nc.dNet)}).`,
    `In that futures book, commercials (hedgers, inverse context) are net ${formatSigned(comm.net)} — ${comm.flow.woLabel.toLowerCase()} (${formatSigned(comm.dNet)}).`,
    `Non-reportable (small traders) sit net ${formatSigned(retail.net)}, ${retail.flow.label.toLowerCase()}; a separate sentiment tool, not part of the COT score.`,
    `WO difference (institutional net minus commercial net, this app's own measure) is ${formatSigned(woDiff)}, ${woIndex.toFixed(0)}th percentile of its own history — ${extreme}.`,
    distributionSetup,
    institutionalCycle,
  ];
  if (flags[0]) parts.push(flags[0] + ".");
  parts.push(
    `The distinction his material makes is the phase, not the size: institutions cutting shorts at an extreme is the profit-taking part of the cycle, while fresh institutional long accumulation is the expansion part. In ${def.pair}, the futures direction reads as ${stanceLabel(pairStance).toLowerCase()}; price still has to ${priceConfirmation} before it becomes a trade.`,
  );
  return { headline, body: parts.join(" ") };
}

function buildStoryline(
  pair: string,
  woDiff: number,
  woDiffChange: number,
  nc: GroupSnapshot,
  comm: GroupSnapshot,
  stance: Stance,
): {
  whoInControl: "buyers" | "sellers" | "mixed";
  controlShift: "large weekly positioning shift" | "stable" | "transitioning";
  cycle: "early accumulation" | "mid-expansion" | "distribution" | "exhaustion" | "mixed";
  confirmation: "confirms" | "contradicts" | "mixed";
  summary: string;
} {
  const pairDifference = USD_BASE_PAIRS.has(pair) ? -woDiff : woDiff;
  const whoInControl =
    pairDifference > 0 ? "buyers" : pairDifference < 0 ? "sellers" : "mixed";
  const controlShift =
    Math.abs(woDiffChange) > 20_000 ? "large weekly positioning shift" :
    Math.abs(woDiffChange) > 5_000 ? "transitioning" :
    "stable";

  const cycle =
    isDistributionSetup(woDiff, nc, comm) ? "distribution" :
    comm.net > 0 && nc.net > 0 && woDiff > 0 ? "early accumulation" :
    nc.net > 0 && comm.net < 0 ? "mid-expansion" :
    comm.net > 0 && nc.net < 0 ? "exhaustion" :
    "mixed";

  const confirmation =
    stance === "strong-bid" || stance === "bid"
      ? (woDiff > 0 ? "confirms" : "contradicts")
      : stance === "strong-offer" || stance === "offer"
        ? (woDiff < 0 ? "confirms" : "contradicts")
        : "mixed";

  const summary =
    whoInControl === "buyers"
      ? `The quoted-pair COT context leans bid for ${pair}; the futures books are the source of that read. Price still needs to form a weekly trend.`
      : whoInControl === "sellers"
        ? `The quoted-pair COT context leans offered for ${pair}; the futures books are the source of that read. Price still needs to form a weekly trend.`
        : `The two futures books are mixed, so the report does not establish control for ${pair} on its own; his answer is to wait for the chart.`;

  return { whoInControl, controlShift, cycle, confirmation, summary };
}

function buildZoneRead(pair: string, woDiff: number): {
  label: string;
  quality: "Not assessed";
  proximity: string;
  alignment: "Not assessed";
  reminder: string;
} {
  const pairDifference = USD_BASE_PAIRS.has(pair) ? -woDiff : woDiff;
  const label = pairDifference > 0 ? "COT demand context" : pairDifference < 0 ? "COT supply context" : "Balanced COT context";
  const quality = "Not assessed";
  const proximity = "Price proximity cannot be measured from COT positioning; map and confirm a chart zone.";
  return {
    label,
    quality,
    proximity,
    alignment: "Not assessed",
    reminder: "This is positioning context, not a price zone. Use a trader-confirmed chart zone and price reaction before entry.",
  };
}

export function buildTriggerLogic(
  woIndex: number,
  comm: Pick<GroupSnapshot, "net">,
  noncomm: Pick<GroupSnapshot, "net">,
  stance: Stance,
  pair?: string,
): TriggerLogic {
  const pairStance = pair ? stanceInPairQuote(pair, stance) : stance;
  const pairLabel = stanceLabel(pairStance).toUpperCase();
  const quoteNote = pair && USD_BASE_PAIRS.has(pair)
    ? ` The ${pair.slice(3)} futures direction is reversed in the ${pair} quote.`
    : "";
  const strongBidMatched = woIndex > 75 && comm.net < 0 && noncomm.net > 0;
  if (stance === "strong-bid") {
    return {
      label: pairLabel,
      rule: `WO-difference percentile above 75 AND commercial net negative (hedgers positioned for a rise) AND institutional net positive.${quoteNote}`,
      matched: strongBidMatched,
    };
  }
  if (stance === "strong-offer") {
    return {
      label: pairLabel,
      rule: `WO-difference percentile below 25 AND commercial net positive (hedgers positioned for a decline) AND institutional net negative.${quoteNote}`,
      matched: woIndex < 25 && comm.net > 0 && noncomm.net < 0,
    };
  }
  return {
    label: pairLabel === "BALANCED" ? "WAIT" : pairLabel,
    rule: `This directional COT bias is a storyline, not a complete trigger; his method still needs a mapped price zone and a weekly trend before anything is called.${quoteNote}`,
    matched: false,
  };
}

/**
 * A COT read can only ever be forming: the report says what the book did, and
 * his method keeps the label at WAIT until price forms a weekly trend. There is
 * no "confirmed" or "expired" state in this app, because nothing here reads
 * price.
 */
function buildThesisStatus(
  stance: Stance,
): ThesisStatus {
  return stance === "balanced" ? "WAITING" : "FORMING";
}

function buildTrendlineRead(): {
  status: "Not assessed";
  direction: "Not assessed";
  alignment: "Not assessed";
  summary: string;
} {
  return {
    status: "Not assessed",
    direction: "Not assessed",
    alignment: "Not assessed",
    summary: "A COT positioning percentile is not a price trendline. Assess market structure separately before treating the thesis as confirmed.",
  };
}

function buildSherlockSteps(
  pair: string,
  woDiff: number,
  stance: Stance,
): Array<{ label: string; state: "check" | "watch" | "cross"; detail: string }> {
  const monthly: { label: string; state: "check" | "watch" | "cross"; detail: string } = {
    label: "Monthly (Macro Structure)",
    state: "watch",
    detail: "Monthly price structure is not included in this COT report; confirm the macro chart independently.",
  };

  const pairDifference = USD_BASE_PAIRS.has(pair) ? -woDiff : woDiff;
  const pairStance = stanceInPairQuote(pair, stance);
  const pairDifferenceDirection = Math.sign(pairDifference);
  const pairStanceDirection = pairStance === "bid" || pairStance === "strong-bid"
    ? 1
    : pairStance === "offer" || pairStance === "strong-offer"
      ? -1
      : 0;
  const weeklyState = pairStanceDirection === 0 || pairDifferenceDirection === 0
    ? "watch"
    : pairStanceDirection === pairDifferenceDirection ? "check" : "cross";
  const weekly: { label: string; state: "check" | "watch" | "cross"; detail: string } = {
    label: "Weekly (COT Positioning)",
    state: weeklyState,
    detail: `WO difference is ${formatSigned(woDiff)} in the futures book; its quoted-pair context is ${pairDifferenceDirection > 0 ? "bid" : pairDifferenceDirection < 0 ? "offer" : "neutral"} for ${pair}.`,
  };

  const daily: { label: string; state: "check" | "watch" | "cross"; detail: string } = {
    label: "Daily (Zone Identification)",
    state: "watch",
    detail: "No price zone is derived from COT contracts; map and confirm a daily supply or demand area on the chart.",
  };

  const hourly: { label: string; state: "check" | "watch" | "cross"; detail: string } = {
    label: "4H / 1H (Entry Preparation)",
    state: "watch",
    detail: "Lower-timeframe candles are not analyzed here; wait for a price trigger inside the confirmed zone.",
  };

  return [monthly, weekly, daily, hourly];
}

function buildPressureStatus(pair: string, woDiff: number, stance: Stance): {
  state: "BULLISH PRESSURE" | "BEARISH PRESSURE" | "NEUTRAL" | "TRANSITIONING";
  crossReference: "Aligned" | "Diverging" | "Contradicting" | "Neutral";
  alert: string;
} {
  const pairDifference = USD_BASE_PAIRS.has(pair) ? -woDiff : woDiff;
  const pairStance = stanceInPairQuote(pair, stance);
  const state =
    pairDifference > 0 ? "BULLISH PRESSURE" :
    pairDifference < 0 ? "BEARISH PRESSURE" :
    "NEUTRAL";

  const crossReference: "Aligned" | "Diverging" | "Contradicting" | "Neutral" =
    (pairStance === "bid" || pairStance === "strong-bid") && pairDifference > 0 ? "Aligned" :
    (pairStance === "offer" || pairStance === "strong-offer") && pairDifference < 0 ? "Aligned" :
    (pairStance === "balanced" ? "Neutral" : "Diverging");

  return {
    state,
    crossReference,
    alert: crossReference === "Aligned"
      ? "Pressure agrees with the positioning read. His method still asks for a mapped zone and a weekly trend before any label."
      : crossReference === "Diverging"
        ? "Pressure is starting to contradict the positioning read. His answer in that state is to wait."
        : "Pressure is mixed, so the positioning read is not yet usable on its own.",
  };
}

function buildConfluenceScore(
  report: { woDiff: number; woIndex: number; noncomm: GroupSnapshot; comm: GroupSnapshot; bookSize: number; averageBookSize: number; },
): { score: number; total: number; label: "HIGH CONFLUENCE" | "MID CONFLUENCE" | "LOW CONFLUENCE"; summary: string; checks: Array<{ label: string; active: boolean }> } {
  const direction = Math.sign(report.woDiff);
  // Five checks, all on the institutional and commercial books. Retail and open
  // interest are context in his material, so they are not counted as agreement.
  const checks = [
    { label: "Institutional book directional", active: direction !== 0 },
    { label: "Commercial hedge context agrees", active: direction !== 0 && Math.sign(report.comm.net) === -direction },
    { label: "Positioning at a record or extreme", active: report.noncomm.net >= report.noncomm.maxAll || report.noncomm.net <= report.noncomm.minAll || report.woIndex >= 75 || report.woIndex <= 25 },
    { label: "Institutional flow agrees", active: direction !== 0 && report.noncomm.dNet !== 0 && Math.sign(report.noncomm.dNet) === direction },
    { label: "Book size expanding", active: report.bookSize > 0 && report.bookSize >= report.averageBookSize },
  ];
  const score = checks.filter((check) => check.active).length;
  const label = score >= 4 ? "HIGH CONFLUENCE" : score >= 2 ? "MID CONFLUENCE" : "LOW CONFLUENCE";
  const summary =
    score >= 4
      ? "The institutional book, the hedging context and the flow all agree. In White Oak's read this is a storyline with direction, not an entry: price still has to form a weekly trend or remove weekly supply."
      : score >= 2
        ? "Part of the COT story agrees with itself. Keep it on watch until price confirms."
        : "COT agreement is limited; his instruction for this state is to wait.";
  return { score, total: checks.length, label, summary, checks };
}

function buildHistoricalSetup(woIndex: number): { label: string; conviction: string; summary: string; } {
  if (woIndex >= 80) {
    return {
      label: "Upper-tail historical positioning",
      conviction: "Extreme positioning context; not a performance estimate",
      summary: "The WO difference is near the upper end of its observed range. This marks a positioning extreme; it does not establish distribution, exhaustion, or a probability of reversal. Check participant flows and price structure independently.",
    };
  }
  if (woIndex <= 20) {
    return {
      label: "Lower-tail historical positioning",
      conviction: "Extreme positioning context; not a performance estimate",
      summary: "The WO difference is near the lower end of its observed range. This marks a positioning extreme; it does not establish capitulation, exhaustion, or a probability of reversal. Check participant flows and price structure independently.",
    };
  }
  return {
    label: "Middle-range historical positioning",
    conviction: "Positioning context only",
    summary: "The current reading sits around the middle of the observed range. This is descriptive context, not a measured setup or probability estimate.",
  };
}

export function analyzeInstrument(
  def: (typeof INSTRUMENTS)[number],
  rows: CotRawRow[],
): InstrumentReport | null {
  const prints = rowsToPrints(rows);
  if (prints.length < 8) return null;
  const latest = prints[prints.length - 1]!;
  const prev = prints[prints.length - 2];
  const nc = snapshot(prints, "noncomm");
  const comm = snapshot(prints, "comm");
  const retail = snapshot(prints, "retail");
  const woDiff = latest.woDiff;
  const woDiffChange = prev ? woDiff - prev.woDiff : 0;
  const woWindow = prints.map((p) => p.woDiff);
  const woIndex = cotIndex(woDiff, woWindow);
  const woAvg13 = mean(prints.slice(-AVG_WINDOW).map((p) => p.woDiff));
  const retailDiverging = isRetailExtremeAgainstWo(retail.net, retail.index, woDiff);

  const series: SeriesPoint[] = prints.map((p) => ({
    d: p.date,
    n: p.noncomm.net,
    c: p.comm.net,
    r: p.retail.net,
    w: p.woDiff,
    o: p.oi,
  }));
  const averageBookSize = mean(prints.slice(-AVG_WINDOW).map((p) => p.noncomm.long + p.noncomm.short));

  const { score, stance, flags } = scoreReading(
    woDiff,
    woIndex,
    nc,
    comm,
    retail,
    latest.oiChange,
  );
  if (retailDiverging) {
    flags.push(
      woDiff >= 0
        ? "Retail divergence — small traders fading the bid; a separate sentiment warning, not a COT signal"
        : "Retail divergence — small traders chasing the offer; a separate sentiment warning, not a COT signal",
    );
  }
  const tradingSignal = buildTradingSignal(def.pair, comm, nc, woDiff);
  const positioningWarning = buildPositioningWarning(def.pair, stance, nc, retail, woIndex, latest.oiChange);
  const { headline, body } = narrative(def, nc, comm, retail, woDiff, woIndex, stance, flags);
  const storyline = buildStoryline(def.pair, woDiff, woDiffChange, nc, comm, stance);
  const zone = buildZoneRead(def.pair, woDiff);
  const trendline = buildTrendlineRead();
  const sherlock = buildSherlockSteps(def.pair, woDiff, stance);
  const pressure = buildPressureStatus(def.pair, woDiff, stance);
  const confluence = buildConfluenceScore({
    woDiff,
    woIndex,
    noncomm: nc,
    comm,
    bookSize: nc.long + nc.short,
    averageBookSize,
  });
  const historical = buildHistoricalSetup(woIndex);
  const triggerLogic = buildTriggerLogic(woIndex, comm, nc, stance, def.pair);
  const thesisStatus = buildThesisStatus(stance);
  const pairStance = stanceInPairQuote(def.pair, stance);
  const weeklyBias =
    pairStance === "strong-bid" || pairStance === "bid"
      ? `${def.pair} — BULLISH COT BIAS THIS WEEK\nPositioning thesis: the ${def.symbol} futures read maps to a bid in ${def.pair}. Wait for price to react at a trader-mapped demand zone and define invalidation from market structure before entry.`
      : pairStance === "strong-offer" || pairStance === "offer"
        ? `${def.pair} — BEARISH COT BIAS THIS WEEK\nPositioning thesis: the ${def.symbol} futures read maps to an offer in ${def.pair}. Wait for price to reject a trader-mapped supply zone and define invalidation from market structure before entry.`
        : `${def.pair} — RANGE / WAIT-AND-SEE BIAS THIS WEEK\nInstitutional thesis: the current read is neutral and the positional signal is not yet strong enough to force a trade. Wait for a fresh supply/demand break or clear COT confirmation.`;

  return {
    code: def.code,
    symbol: def.symbol,
    name: def.name,
    pair: def.pair,
    category: def.category,
    exchange: def.exchange,
    asOf: latest.date,
    oi: latest.oi,
    oiChange: latest.oiChange,
    noncomm: nc,
    comm,
    retail,
    woDiff,
    woDiffChange,
    woIndex,
    woAvg13,
    stance,
    thesisStatus,
    triggerLogic,
    tradingSignal,
    positioningWarning,
    score,
    headline,
    body,
    flags,
    series,
    storyline,
    zone,
    trendline,
    sherlock,
    pressure,
    weeklyBias,
    confluence,
    historical,
  };
}

export function analyzeBoard(rows: CotRawRow[]): InstrumentReport[] {
  const byCode = new Map<string, CotRawRow[]>();
  for (const row of rows) {
    const code = row.cftc_contract_market_code;
    const list = byCode.get(code);
    if (list) list.push(row);
    else byCode.set(code, [row]);
  }
  const reports: InstrumentReport[] = [];
  for (const def of INSTRUMENTS) {
    const group = byCode.get(def.code);
    if (!group) continue;
    const report = analyzeInstrument(def, group);
    if (report) reports.push(report);
  }
  return reports;
}

export function lagNote(asOf: string): string {
  return `Positions as of ${asOf} (Tuesday). CFTC publishes the following Friday — a standing three-day lag.`;
}

export function formatNet(value: number): string {
  return formatContracts(value);
}
