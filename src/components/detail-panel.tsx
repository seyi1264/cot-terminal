import * as Dialog from "@radix-ui/react-dialog";
import { Info, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatContracts, formatDate, formatSigned } from "@/lib/cot/format";
import { getMarketHistory, getMarketPrice, getMarketTimeframes, MARKET_PRICE_REFRESH_MS, type MarketCandle } from "@/lib/cot/price.functions";
import { analyzePositioningPriceAnalogs, type PositioningPriceAnalogRead } from "@/lib/cot/positioning-price-analogs";
import { doesStanceSupportZone, PRICE_SYMBOLS, stanceInPairQuote } from "@/lib/cot/instruments";
import { chooseActiveZone, instrumentZoneSummary } from "@/lib/cot/zone-selection";
import { analyzeMultiTimeframe, type MultiTimeframeRead } from "@/lib/cot/price-action";
import {
  describePriceConfirmation,
  readInstrumentForce,
  type ForceOfPriceRead,
  type MarketSequence,
} from "@/lib/cot/force-price";
import { currentPointInTimePercentile } from "@/lib/cot/positioning-history";
import { listThesisZones, type ThesisZone } from "@/lib/cot/zones.functions";
import type { InstrumentReport } from "@/lib/cot/types";
import {
  getCotPeriodPriceChange,
  hasCommercialExitContext,
  isDistributionSetup,
  interpretOpenInterestContext,
  summarizeRetailDivergence,
} from "@/lib/cot/white-oak";
import { GroupStats } from "@/components/group-stats";
import { IndexBar } from "@/components/index-bar";
import { NetChart, WoChart } from "@/components/net-chart";
import { NewsFeed } from "@/components/news-feed";
import { StanceChip } from "@/components/stance-chip";
import { Button } from "@/components/ui/button";
import { ZoneEditor } from "@/components/zone-editor";
import { WhiteOakSources } from "@/components/white-oak-sources";
import { cn } from "@/lib/utils";

type MarketConfirmation = {
  status: "loading" | "ready" | "unavailable";
  currentPrice: number | null;
  previousClose: number | null;
  cotPeriodPriceChange: number | null;
  zone: ThesisZone | null;
  priceAction: MultiTimeframeRead | null;
  positioningAnalogs: PositioningPriceAnalogRead | null;
};

export function DetailPanel({
  report,
  open,
  onClose,
}: {
  report: InstrumentReport | null;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-bg/70 data-[state=open]:animate-in" />
        <Dialog.Content
          className="fixed inset-y-0 right-0 z-50 flex w-full max-w-2xl flex-col overflow-y-auto overflow-x-hidden bg-bg-elevated shadow-[var(--shadow-border)] outline-none data-[state=open]:animate-in"
          aria-describedby={undefined}
        >
          {report ? <DetailBody report={report} onClose={onClose} /> : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function DetailBody({
  report,
  onClose,
}: {
  report: InstrumentReport;
  onClose: () => void;
}) {
  const [marketConfirmation, setMarketConfirmation] = useState<MarketConfirmation>({
    status: "loading",
    currentPrice: null,
    previousClose: null,
    cotPeriodPriceChange: null,
    zone: null,
    priceAction: null,
    positioningAnalogs: null,
  });
  const [materialsOpen, setMaterialsOpen] = useState(false);
  const [weeklyCandles, setWeeklyCandles] = useState<MarketCandle[]>([]);
  const forceRead = useMemo(
    () => readInstrumentForce(report.series, weeklyCandles, currentPointInTimePercentile(report)),
    [report, weeklyCandles],
  );
  const sequence = forceRead.sequence;
  const zonesRef = useRef<ThesisZone[]>([]);
  const priceRef = useRef<number | null>(null);
  /** Re-read the saved zones after the editor writes one. */
  const [zoneRevision, setZoneRevision] = useState(0);
  const [zoneSummary, setZoneSummary] = useState({ total: 0, usable: 0, breached: 0 });
  const recent = useMemo(() => [...report.series].slice(-13).reverse(), [report.series]);
  const signalChecklist = useMemo(() => {
    const distributionSetup = isDistributionSetup(report.woDiff, report.noncomm, report.comm);
    const commercialExit = hasCommercialExitContext(report.comm, report.woDiff, report.oiChange, report.series);
    // His accumulation read is the institutional book growing. Exchange open
    // interest is context in his material, so it is not required here.
    const freshAccumulation = report.noncomm.net > 0 && report.noncomm.flow.kind === "accum-long";
    // A row that is not met describes the test and this week's reading; it must
    // never read as if the pattern were there.
    const hedgePercentile = report.comm.index.toFixed(0);
    const institutionalPercentile = report.noncomm.index.toFixed(0);
    return [
      {
        label: "Distribution / top-risk",
        active: distributionSetup,
        detail: distributionSetup
          ? `hedgers are net short at the ${hedgePercentile}th percentile of their own history while the institutions are net long at the ${institutionalPercentile}th — his profit-taking context, not a reversal call, and not a scored factor.`
          : `not present: hedgers sit at the ${hedgePercentile}th percentile and the institutions at the ${institutionalPercentile}th. His distribution read needs hedgers net short below the 35th percentile while the institutions are net long above the 65th.`,
      },
      {
        label: "Commercial unwind",
        active: commercialExit,
        detail: commercialExit
          ? "hedge shorts are shrinking while the WO difference rolls off a recent peak with open interest contracting. Context only — open interest is not scored and price is not read here."
          : "not present this week: it needs hedge shorts shrinking while the WO difference rolls off a recent peak with open interest contracting. Context only.",
      },
      {
        label: "Fresh institutional accumulation",
        active: freshAccumulation,
        detail: freshAccumulation
          ? `the institutions are adding longs (${report.noncomm.flow.label.toLowerCase()}) on a net position of ${formatSigned(report.noncomm.net)}. A COT accumulation pattern, not price confirmation.`
          : `the institutions are not adding longs: ${report.noncomm.flow.label.toLowerCase()} on a net position of ${formatSigned(report.noncomm.net)}.`,
      },
    ];
  }, [report]);

  const oiContext = useMemo(
    () =>
      interpretOpenInterestContext({
        oiChange: report.oiChange,
        cotPeriodPriceChange: marketConfirmation.cotPeriodPriceChange,
        commercialNet: report.comm.net,
        woDiff: report.woDiff,
      }),
    [marketConfirmation.cotPeriodPriceChange, report.comm.net, report.oiChange, report.woDiff],
  );

  const retailContext = useMemo(
    () =>
      summarizeRetailDivergence({
        retailNet: report.retail.net,
        retailIndex: report.retail.index,
        woDiff: report.woDiff,
        stance: report.stance,
      }),
    [report.retail.index, report.retail.net, report.stance, report.woDiff],
  );

  const methodology = report.storyline;
  const zone = report.zone;
  const trendline = report.trendline;
  const sherlock = report.sherlock ?? [];
  const pressure = report.pressure;
  const confluence = report.confluence;
  const weeklyBias = report.weeklyBias ?? "";

  useEffect(() => {
    let active = true;
    const symbol = PRICE_SYMBOLS[report.pair];
    setMarketConfirmation({ status: "loading", currentPrice: null, previousClose: null, cotPeriodPriceChange: null, zone: null, priceAction: null, positioningAnalogs: null });
    if (!symbol) {
      setMarketConfirmation((current) => ({ ...current, status: "unavailable" }));
      return () => { active = false; };
    }
    zonesRef.current = [];
    void Promise.all([
      getMarketPrice({ data: { symbol } }),
      getMarketTimeframes({ data: { symbol } }),
      getMarketHistory({ data: { symbol } }).catch(() => []),
      listThesisZones().catch(() => [] as ThesisZone[]),
    ]).then(([price, timeframes, priceHistory, zones]) => {
      if (!active) return;
      zonesRef.current = zones;
      priceRef.current = price.close;
      setZoneSummary(instrumentZoneSummary(zones, report.code, price.close));
      setWeeklyCandles(timeframes.weekly);
      const currentZone = chooseActiveZone(
        zones,
        report.code,
        price.close,
        (direction) => doesStanceSupportZone(report.pair, report.stance, direction),
      );
      setMarketConfirmation({
        status: "ready",
        currentPrice: price.close,
        previousClose: timeframes.daily.at(-2)?.close ?? null,
        cotPeriodPriceChange: getCotPeriodPriceChange(
          timeframes.daily,
          report.series.at(-2)?.d,
          report.asOf,
        ),
        zone: currentZone,
        priceAction: analyzeMultiTimeframe(timeframes),
        positioningAnalogs: analyzePositioningPriceAnalogs(
          report.series,
          priceHistory,
          report.noncomm.net,
          report.noncomm.index,
          report.noncomm.dShort > 0 && report.noncomm.dNet < 0,
        ),
      });
    }).catch(() => {
      if (active) setMarketConfirmation({ status: "unavailable", currentPrice: null, previousClose: null, cotPeriodPriceChange: null, zone: null, priceAction: null, positioningAnalogs: null });
    });
    return () => { active = false; };
  }, [
    report.asOf,
    report.code,
    report.noncomm.dNet,
    report.noncomm.dShort,
    report.noncomm.index,
    report.noncomm.net,
    report.pair,
    report.series,
    report.stance,
  ]);

  useEffect(() => {
    const symbol = PRICE_SYMBOLS[report.pair];
    if (!symbol) return;
    let active = true;
    const interval = window.setInterval(() => {
      void getMarketPrice({ data: { symbol } }).then(({ close }) => {
        if (!active) return;
        priceRef.current = close;
        setZoneSummary(instrumentZoneSummary(zonesRef.current, report.code, close));
        setMarketConfirmation((current) => ({
          ...current,
          status: current.status === "unavailable" ? "ready" : current.status,
          currentPrice: close,
          zone: chooseActiveZone(
            zonesRef.current,
            report.code,
            close,
            (direction) => doesStanceSupportZone(report.pair, report.stance, direction),
          ),
        }));
      }).catch(() => {});
    }, MARKET_PRICE_REFRESH_MS);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [report.code, report.pair, report.stance]);

  // Saving, editing or removing a zone in the editor has to reach the trade gate
  // immediately; without this the panel kept the zones it read when it opened.
  useEffect(() => {
    if (zoneRevision === 0) return;
    let active = true;
    void listThesisZones().catch(() => [] as ThesisZone[]).then((zones) => {
      if (!active) return;
      zonesRef.current = zones;
      const price = priceRef.current;
      setZoneSummary(instrumentZoneSummary(zones, report.code, price));
      setMarketConfirmation((current) => ({
        ...current,
        zone: chooseActiveZone(
          zones,
          report.code,
          price,
          (direction) => doesStanceSupportZone(report.pair, report.stance, direction),
        ),
      }));
    });
    return () => { active = false; };
  }, [zoneRevision, report.code, report.pair, report.stance]);

  return (
    <div className="flex min-h-full flex-col">
      <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-border bg-bg-elevated/95 px-5 py-4 backdrop-blur-sm">
        <div>
          <Dialog.Title className="font-display text-2xl font-medium tracking-tight text-fg">
            {report.symbol}
            {report.pair !== report.symbol ? (
              <span className="ml-2 text-base text-muted">{report.pair}</span>
            ) : null}
          </Dialog.Title>
          <p className="mt-1 text-sm text-muted">
            {report.name} · {report.exchange} · as of {formatDate(report.asOf)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StanceChip stance={stanceInPairQuote(report.pair, report.stance)} />
          <Button variant="quiet" size="icon" onClick={onClose} aria-label="Close">
            <X className="size-5" />
          </Button>
        </div>
      </header>

      <div className="space-y-8 px-5 py-6">
        <section className="grid gap-3 sm:grid-cols-[auto_1fr] sm:items-start">
          <span className={cn(
            "inline-flex h-fit items-center justify-center rounded-full border px-3 py-1 text-[10px] font-semibold tracking-[0.14em]",
            report.thesisStatus === "FORMING" && "border-accent/50 bg-accent/10 text-accent",
            report.thesisStatus === "WAITING" && "border-border bg-bg-subtle text-muted",
          )}>{report.thesisStatus}</span>
          <div className="rounded-lg border border-accent/55 bg-[#272118] p-4 shadow-[0_0_0_1px_rgb(200_192_176_/_0.08)]">
            <div className="flex items-center gap-2 text-accent">
              <Info className="size-4" />
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em]">Trigger logic: {report.triggerLogic.label}</p>
            </div>
            <p className="mt-2 text-sm font-medium leading-relaxed text-fg">{report.triggerLogic.rule}</p>
            <p className="mt-2 text-xs text-muted">{report.triggerLogic.matched ? "The COT conditions are present; confirm price at a mapped chart zone before entry." : "The directional label is not a complete trigger; price and a mapped chart zone still require confirmation."}</p>
          </div>
        </section>

        <TradingSignalPanel
          signal={report.tradingSignal}
          positioningWarning={report.positioningWarning}
          market={marketConfirmation}
          zoneSummary={zoneSummary}
          pair={report.pair}
          stance={report.stance}
          positioning={{ net: report.noncomm.net, index: report.noncomm.index, dShort: report.noncomm.dShort, dNet: report.noncomm.dNet }}
          weeklyTrend={forceRead.force ? forceRead.force.weekly.trend : null}
          confirmation={describePriceConfirmation(weeklyCandles)}
        />

        <ForcePanel force={forceRead.force} sequence={sequence} />

        <section>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-wide text-subtle">White Oak reading</p>
              <h3 className="mt-1 font-display text-xl text-fg">{report.headline}</h3>
            </div>
            <button
              type="button"
              onClick={() => setMaterialsOpen(true)}
              className="shrink-0 rounded-full border border-border px-3 py-1 text-[11px] text-muted hover:border-accent/50 hover:text-accent"
            >
              Sources
            </button>
          </div>
          <p className="mt-3 max-w-prose text-sm leading-relaxed text-muted">{report.body}</p>

          <div className="mt-4 rounded-lg border border-border bg-bg p-3">
            <p className="text-[11px] uppercase tracking-[0.14em] text-subtle">What the two books are doing (context, not score)</p>
            <ul className="mt-3 space-y-2">
              {signalChecklist.map((item) => (
                <li key={item.label} className="flex items-start gap-2 text-sm">
                  <span className={item.active ? "mt-0.5 inline-flex size-2.5 shrink-0 rounded-full bg-accent" : "mt-0.5 inline-flex size-2.5 shrink-0 rounded-full bg-border"} aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="font-medium text-fg">{item.label}:</span>{" "}
                    <span className={item.active ? "text-fg" : "text-muted"}>{item.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {report.symbol === "DXY" && report.comm.net < 0 && report.noncomm.net > 0 ? (
            <div className="mt-3 rounded-lg border border-border bg-bg p-3 text-sm leading-relaxed text-muted">
              <span className="font-medium text-fg">Cross-market framework:</span> DXY weakness can often
              align with EUR/USD and GBP/USD strength and gold support, while USD/CHF and USD/JPY can
              soften as the dollar loses relative strength. This is directional context, not a guarantee.
            </div>
          ) : null}
          {report.flags.length > 1 ? (
            <ul className="mt-4 space-y-1.5">
              {report.flags.slice(1).map((flag) => (
                <li key={flag} className="text-sm text-fg">
                  {flag}
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="WO difference (futures)" value={formatSigned(report.woDiff)} tone={report.woDiff >= 0 ? "bid" : "offer"} />
          <Stat label="Week change" value={formatSigned(report.woDiffChange)} />
          <Stat label="Open interest" value={formatContracts(report.oi)} hint={formatSigned(report.oiChange)} />
          <Stat label="13-week WO avg" value={formatSigned(report.woAvg13)} />
        </section>

        <section className="grid gap-3 md:grid-cols-2">
          <DecisionCard
            title="Open interest read (context only)"
            tone={oiContext.tone}
            label={oiContext.label}
          />
          <DecisionCard
            title="Retail divergence (separate tool)"
            tone={retailContext.tone}
            label={retailContext.label}
          />
        </section>

        <details className="border-t border-border pt-5">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium text-fg [&::-webkit-details-marker]:hidden">
            Market structure and methodology
            <span className="text-xs font-normal text-muted">Story, zones, and process</span>
          </summary>
          <div className="mt-4 space-y-4">
        {methodology ? (
          <section className="rounded-lg border border-border bg-bg p-4">
            <p className="text-[11px] uppercase tracking-[0.14em] text-subtle">Market storyline</p>
            <div className="mt-3 flex flex-wrap gap-2 text-[10px] uppercase tracking-[0.12em] text-muted">
              <span className="rounded-full border border-border px-2 py-1">Control: {methodology.whoInControl}</span>
              <span className="rounded-full border border-border px-2 py-1">Shift: {methodology.controlShift}</span>
              <span className="rounded-full border border-border px-2 py-1">Cycle: {methodology.cycle}</span>
              <span className="rounded-full border border-border px-2 py-1">COT check: {methodology.confirmation}</span>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-muted">{methodology.summary}</p>
          </section>
        ) : null}

        {zone || trendline || pressure ? (
          <section className="grid gap-3 md:grid-cols-3">
            {zone ? (
              <div className="rounded-lg border border-border bg-bg p-3">
                <p className="text-[11px] uppercase tracking-[0.14em] text-subtle">Supply & demand</p>
                <p className="mt-2 font-medium text-fg">{zone.label}</p>
                <p className="mt-2 text-xs text-muted">Quality: {zone.quality}</p>
                <p className="text-xs text-muted">Proximity: {zone.proximity}</p>
                <p className="mt-2 text-xs text-fg">Alignment: {zone.alignment}</p>
                <p className="mt-2 text-xs leading-relaxed text-muted">{zone.reminder}</p>
              </div>
            ) : null}
            {trendline ? (
              <div className="rounded-lg border border-border bg-bg p-3">
                <p className="text-[11px] uppercase tracking-[0.14em] text-subtle">Institutional trendline</p>
                <p className="mt-2 font-medium text-fg">{trendline.status}</p>
                <p className="mt-2 text-xs text-muted">Direction: {trendline.direction}</p>
                <p className="text-xs text-fg">Alignment: {trendline.alignment}</p>
                <p className="mt-2 text-xs leading-relaxed text-muted">{trendline.summary}</p>
              </div>
            ) : null}
            {pressure ? (
              <div className="rounded-lg border border-border bg-bg p-3">
                <p className="text-[11px] uppercase tracking-[0.14em] text-subtle">Positioning pressure (own measure)</p>
                <p className="mt-2 font-medium text-fg">{pressure.state}</p>
                <p className="mt-2 text-xs text-fg">Cross-reference: {pressure.crossReference}</p>
                <p className="mt-2 text-xs leading-relaxed text-muted">{pressure.alert}</p>
              </div>
            ) : null}
          </section>
        ) : null}

        {sherlock.length ? (
          <section className="rounded-lg border border-border bg-bg p-4">
            <p className="text-[11px] uppercase tracking-[0.14em] text-subtle">Sherlock process (his Level One checklist)</p>
            <div className="mt-3 space-y-2">
              {sherlock.map((step) => (
                <div key={step.label} className="flex gap-3 rounded-md border border-border bg-bg-elevated p-2.5">
                  <span className={step.state === "check" ? "mt-0.5 size-2.5 rounded-full bg-bid" : step.state === "watch" ? "mt-0.5 size-2.5 rounded-full bg-muted" : "mt-0.5 size-2.5 rounded-full bg-offer"} />
                  <div>
                    <p className="text-xs font-medium uppercase tracking-[0.12em] text-fg">{step.label}</p>
                    <p className="mt-1 text-sm text-muted">{step.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {weeklyBias ? (
          <section className="rounded-lg border border-accent/25 bg-accent/5 p-4">
            <p className="text-[11px] uppercase tracking-[0.14em] text-subtle">Weekly bias statement</p>
            <pre className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-fg">{weeklyBias}</pre>
          </section>
        ) : null}

          </div>
        </details>

        <SynthesisPanel report={report} />

        <details open={marketConfirmation.status === "ready" && !marketConfirmation.zone} className="border-t border-border pt-4">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium text-fg [&::-webkit-details-marker]:hidden">
            Manage price zones
            <span className="text-xs font-normal text-muted">
              {marketConfirmation.zone ? `${marketConfirmation.zone.direction} zone active` : marketConfirmation.status === "loading" ? "Checking saved zones" : "No active zone"}
            </span>
          </summary>
          <div className="mt-4">
            <ZoneEditor report={report} onZonesChanged={() => setZoneRevision((revision) => revision + 1)} />
          </div>
        </details>

        <details className="border-t border-border pt-4">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium text-fg [&::-webkit-details-marker]:hidden">
            Positioning evidence
            <span className="text-xs font-normal text-muted">Scores, groups, charts, and history</span>
          </summary>
          <div className="mt-4 space-y-6">
        {confluence ? (
          <section className="rounded-lg border border-border bg-bg p-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-[11px] uppercase tracking-[0.14em] text-subtle">Confluence score</p>
                <p className="mt-1 font-display text-xl text-fg">{confluence.label}</p>
              </div>
              <div className="text-right">
                <p className="font-mono text-2xl text-fg">{confluence.score}/{confluence.total}</p>
                <p className="text-[10px] uppercase tracking-[0.12em] text-muted">Checks active</p>
              </div>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-muted">{confluence.summary}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {confluence.checks.map((item) => (
                <span key={item.label} className={item.active ? "rounded-full border border-bid/35 bg-bid/10 px-2 py-1 text-[10px] uppercase tracking-[0.12em] text-bid" : "rounded-full border border-border px-2 py-1 text-[10px] uppercase tracking-[0.12em] text-muted"}>
                  {item.label}
                </span>
              ))}
            </div>
          </section>
        ) : null}

        {report.historical ? (
          <section className="rounded-lg border border-border bg-bg p-4">
            <p className="text-[11px] uppercase tracking-[0.14em] text-subtle">Historical positioning context</p>
            <p className="mt-2 font-medium text-fg">{report.historical.label}</p>
            <p className="mt-2 text-sm text-fg">{report.historical.conviction}</p>
            <p className="mt-2 text-sm leading-relaxed text-muted">{report.historical.summary}</p>
          </section>
        ) : null}

        <IndexBar value={report.woIndex} label="WO difference percentile, this market's own history (0–100)" />

        <div className="grid gap-3 md:grid-cols-3">
          <GroupStats
            title="Non-commercial"
            subtitle="Banks, hedge funds, and institutions"
            snap={report.noncomm}
          />
          <GroupStats
            title="Commercial"
            subtitle="Corporate hedgers"
            snap={report.comm}
          />
          <GroupStats
            title="Non-reportable"
            subtitle="Small traders / retail"
            snap={report.retail}
          />
        </div>

        <section>
          <h3 className="mb-3 font-display text-lg text-fg">Net positions by CFTC group</h3>
          <NetChart series={report.series} />
        </section>

        <section>
          <h3 className="mb-3 font-display text-lg text-fg">WO difference (this app&apos;s own measure)</h3>
          <p className="mb-3 max-w-prose text-sm text-muted">
            Institutional net minus commercial net. Two minuses make a plus: institutions long while
            hedgers are short reads as a combined institutional bid. Kevin Araujo does not publish this
            number.
          </p>
          <WoChart series={report.series} />
        </section>

        <section>
          <h3 className="mb-3 font-display text-lg text-fg">Last 13 weeks</h3>
          <div className="overflow-x-auto rounded-lg shadow-[var(--shadow-border)]">
            <table className="w-full min-w-[36rem] text-left text-xs">
              <thead className="bg-bg-subtle text-muted">
                <tr>
                  <th className="px-3 py-2 font-medium">Week</th>
                  <th className="px-3 py-2 font-medium">Institutions</th>
                  <th className="px-3 py-2 font-medium">Hedgers</th>
                  <th className="px-3 py-2 font-medium">Small traders</th>
                  <th className="px-3 py-2 font-medium">WO diff</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((row) => (
                  <tr key={row.d} className="border-t border-border">
                    <td className="px-3 py-2 text-muted">{formatDate(row.d)}</td>
                    <td className="px-3 py-2 font-mono tabular">{formatSigned(row.n)}</td>
                    <td className="px-3 py-2 font-mono tabular">{formatSigned(row.c)}</td>
                    <td className="px-3 py-2 font-mono tabular">{formatSigned(row.r)}</td>
                    <td className="px-3 py-2 font-mono tabular">{formatSigned(row.w)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
          </div>
        </details>

        <details className="border-t border-border pt-4">
          <summary className="cursor-pointer list-none text-sm font-medium text-fg [&::-webkit-details-marker]:hidden">Related market news</summary>
          <div className="mt-4">
            <NewsFeed symbol={report.pair} stance={report.stance} />
          </div>
        </details>

        <WhiteOakSources open={materialsOpen} onClose={() => setMaterialsOpen(false)} />
      </div>
    </div>
  );
}

function SynthesisPanel({ report }: { report: InstrumentReport }) {
  const pairStance = stanceInPairQuote(report.pair, report.stance);
  const directional = pairStance === "bid" || pairStance === "strong-bid";
  const bearish = pairStance === "offer" || pairStance === "strong-offer";
  const watchFor = directional
    ? `A reaction from a mapped demand zone, followed by his weekly uptrend and an execution trigger. COT context: ${report.zone?.label.toLowerCase() ?? "not assessed"}.`
    : bearish
      ? `A rejection from a mapped supply zone, followed by his weekly downtrend and an execution trigger. COT context: ${report.zone?.label.toLowerCase() ?? "not assessed"}.`
      : "A fresh supply or demand break that moves the positioning read out of balance.";
  const invalidate = directional
    ? "A close through the mapped demand-zone invalidation, or the institutional positioning behind the bias unwinding."
    : bearish
      ? "A close through the mapped supply-zone invalidation, or the institutional positioning behind the bias unwinding."
      : "No directional read appears; his answer stays with waiting.";

  return (
    <section className="border-l-2 border-accent/60 pl-4">
      <div className="flex items-center justify-between gap-4">
        <h3 className="text-sm font-semibold text-fg">Thesis and invalidation</h3>
        <span className="font-mono text-xs text-muted">{report.confluence ? `${report.confluence.score}/${report.confluence.total} checks` : "No score"}</span>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div><p className="text-[10px] uppercase tracking-[0.12em] text-bid">What confirms it</p><p className="mt-1 text-sm leading-relaxed text-muted">{watchFor}</p></div>
        <div><p className="text-[10px] uppercase tracking-[0.12em] text-offer">What invalidates it</p><p className="mt-1 text-sm leading-relaxed text-muted">{invalidate}</p></div>
      </div>
    </section>
  );
}

function DecisionCard({
  title,
  tone,
  label,
}: {
  title: string;
  tone: "strong-bid" | "bid" | "cautious" | "offer" | "strong-offer" | "neutral" | "warning" | "caution";
  label: string;
}) {
  const toneClass =
    tone === "strong-bid" || tone === "bid"
      ? "border-bid/25 bg-bid/5 text-bid"
      : tone === "strong-offer" || tone === "offer"
        ? "border-offer/25 bg-offer/5 text-offer"
        : tone === "warning"
          ? "border-amber-400/35 bg-amber-500/5 text-amber-300"
          : tone === "cautious"
            ? "border-border bg-bg-subtle text-fg"
            : "border-border bg-bg-subtle text-muted";

  return (
    <div className={`rounded-lg border p-3 ${toneClass}`}>
      <p className="text-[11px] uppercase tracking-[0.14em] text-current/80">{title}</p>
      <p className="mt-2 text-sm leading-relaxed text-current">{label}</p>
    </div>
  );
}

function TradingSignalPanel({
  signal,
  positioningWarning,
  market,
  zoneSummary,
  pair,
  stance,
  positioning,
  weeklyTrend,
  confirmation,
}: {
  signal: InstrumentReport["tradingSignal"];
  positioningWarning: InstrumentReport["positioningWarning"];
  market: MarketConfirmation;
  /** Active zones saved for this instrument, and how many price has invalidated. */
  zoneSummary: { total: number; usable: number; breached: number };
  pair: string;
  stance: InstrumentReport["stance"];
  positioning: { net: number; index: number; dShort: number; dNet: number };
  /** His weekly trend, from the same force read the panel shows; null when the weekly history is unavailable. */
  weeklyTrend: "up" | "down" | "range" | null;
  /** His weekly structure in plain words, in place of BOS/CHOCH. */
  confirmation: string;
}) {
  const currentPrice = market.currentPrice;
  const previousClose = market.previousClose;
  const zoneDirection = market.zone?.direction;
  const insideZone = currentPrice !== null && market.zone !== null
    && currentPrice >= market.zone.lowerPrice
    && currentPrice <= market.zone.upperPrice;
  const priceConfirmed = insideZone && previousClose !== null && currentPrice !== null
    && ((zoneDirection === "demand" && currentPrice > previousClose)
      || (zoneDirection === "supply" && currentPrice < previousClose));
  // The monthly/weekly/daily/4H/1H reads are his top-down sequence: the weekly
  // trend is the confirmation, and a trigger on an execution timeframe only
  // times the entry once that trend exists.
  const entryTrigger = market.priceAction
    ? (["daily", "fourHour", "oneHour"] as const)
        .map((timeframe) => market.priceAction!.timeframes[timeframe])
        .find((read) => read.confirmed
          && ((zoneDirection === "demand" && read.structure === "Bullish")
            || (zoneDirection === "supply" && read.structure === "Bearish")))
    : undefined;
  const entryTriggered = entryTrigger !== undefined;
  const aligned = signal.label === "COT context aligned";
  const cotSupportsZone = zoneDirection !== undefined && doesStanceSupportZone(pair, stance, zoneDirection);
  // His entry rule in plain words: the weekly trend has to form in the
  // direction of the zone. A demand entry needs the weekly trend up; a supply
  // entry needs it down. BOS/CHOCH only times it, and it is not the trigger.
  const weeklyTrendConfirms = (zoneDirection === "demand" && weeklyTrend === "up")
    || (zoneDirection === "supply" && weeklyTrend === "down");
  const action = aligned && cotSupportsZone && priceConfirmed && weeklyTrendConfirms && entryTriggered
    ? zoneDirection === "demand" ? "LONG" : "SHORT"
    : "WAIT";
  const tone = action === "LONG" ? "border-bid/40 bg-bid/10" : action === "SHORT" ? "border-offer/40 bg-offer/10" : "border-accent/40 bg-accent/10";
  const actionTone = action === "LONG" ? "text-bid" : action === "SHORT" ? "text-offer" : "text-accent";
  const summary = market.status === "loading"
    ? "Checking current price and your saved chart zone."
    : market.status === "unavailable"
      ? "Live price is unavailable, so none of his confirmation steps can be checked. COT data is context only; no label is issued."
      : !market.zone
        ? zoneSummary.total === 0
          ? "No saved supply or demand zone exists for this instrument. His read needs a mapped zone first."
          : `All ${zoneSummary.total} saved ${zoneSummary.total === 1 ? "zone is" : "zones are"} invalidated by price, so none is usable. Map a fresh zone or move the invalidation.`
        : !cotSupportsZone
          ? `The saved ${market.zone.direction} zone conflicts with the COT bias for ${pair}. His answer is to wait for the two to agree.`
        : !insideZone
          ? `Price is not inside the saved ${market.zone.direction} zone yet. In his method the zone has to be reached before it can react.`
          : weeklyTrend === null
            ? "Weekly price history is unavailable, so his weekly trend cannot be read. Without it there is no label."
            : !weeklyTrendConfirms
              ? `No weekly ${market.zone.direction === "demand" ? "uptrend has formed" : "downtrend has formed"} in the direction of this ${market.zone.direction} zone yet. ${zoneDirection === "demand" ? "In his words, a weekly uptrend has to form, or weekly supply has to be removed, before a long." : "In his words, a weekly downtrend has to form, or weekly demand has to be removed, before a short."}`
              : !priceConfirmed
                ? "Price is inside the saved zone and the weekly trend agrees, but the zone has not been reacted to yet."
                : !entryTriggered
                  ? "The weekly trend and the zone agree; no execution timeframe has produced a confirmed BOS or CHOCH trigger yet."
                  : signal.summary;
  return (
    <section className={`rounded-lg border p-4 ${tone}`} aria-label="Trading signal">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-subtle">Trading signal</p>
          <h2 className={`mt-1 font-display text-2xl ${actionTone}`}>{action}</h2>
        </div>
        <span className="rounded-full border border-current/30 px-2 py-1 text-[10px] uppercase tracking-[0.12em] text-current">{signal.label}</span>
      </div>
      <p className="mt-3 text-sm leading-relaxed text-fg">{summary}</p>
      <p className="mt-2 rounded-md bg-bg/50 p-2 text-xs leading-relaxed text-muted">
        <span className="text-fg">Weekly structure:</span> {confirmation}
      </p>
      <div className={cn(
        "mt-3 rounded-md border p-3",
        positioningWarning.level === "warning" ? "border-amber-400/40 bg-amber-500/10" :
          positioningWarning.level === "watch" ? "border-accent/35 bg-accent/5" : "border-border bg-bg/50",
      )}>
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-accent">{positioningWarning.title}</p>
        <p className="mt-1 text-xs leading-relaxed text-muted">{positioningWarning.summary}</p>
      </div>
      <p className="mt-3 text-xs text-muted">
        {market.currentPrice !== null ? `Live price: ${market.currentPrice} · refreshes every minute` : "Live price: unavailable"}
        {market.zone
          ? ` · Using the ${market.zone.timeframe} ${market.zone.direction} zone ${market.zone.lowerPrice}–${market.zone.upperPrice}`
          : " · Using: no usable zone"}
        {zoneSummary.total > 1 ? ` · ${zoneSummary.total} saved for this market` : ""}
        {zoneSummary.breached > 0 ? ` · ${zoneSummary.breached} invalidated` : ""}
      </p>
      <details className="mt-3 border-t border-border/70 pt-3">
        <summary className="cursor-pointer list-none text-xs font-medium text-muted [&::-webkit-details-marker]:hidden">Execution timeframes and historical detail</summary>
        <div className="mt-3 space-y-3">
      {market.priceAction ? (
        <div className="mt-3 space-y-2 text-xs text-muted">
          <p>Lower timeframes are execution detail. His confirmation is the weekly structure above; these shift labels (BOS/CHOCH) only time the entry once a weekly trend exists, and they have no verdict of their own.</p>
          <p>{market.priceAction.summary}</p>
          <div className="grid gap-2 sm:grid-cols-5">
            {(["monthly", "weekly", "daily", "fourHour", "oneHour"] as const).map((timeframe) => {
              const read = market.priceAction!.timeframes[timeframe];
              return <p key={timeframe} className="rounded-md bg-bg/50 p-2"><strong className="text-fg">{timeframe === "fourHour" ? "4H" : timeframe === "oneHour" ? "1H" : timeframe === "monthly" ? "1M" : timeframe === "weekly" ? "1W" : "1D"}</strong><br />{read.structure} · {read.momentumShift}{read.displacement ? " · displacement" : ""}</p>;
            })}
          </div>
        </div>
      ) : null}
      {market.positioningAnalogs ? (
        <div className="mt-3 rounded-md border border-border bg-bg/50 p-3 text-xs text-muted">
          <p className="font-medium text-fg">Past price after similar COT positioning</p>
          <p className="mt-1 leading-relaxed">This compares the current large-trader book with earlier reports for this market, then shows what price did over the next four weeks.</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            <p className="rounded bg-bg-elevated p-2">Current non-commercial net<br /><strong className="text-fg">{formatSigned(positioning.net)} contracts</strong></p>
            <p className="rounded bg-bg-elevated p-2">Historical rank<br /><strong className="text-fg">{positioning.index.toFixed(0)}th percentile</strong></p>
            <p className="rounded bg-bg-elevated p-2">Latest weekly change<br /><strong className="text-fg">Short contracts {positioning.dShort > 0 ? "increased" : positioning.dShort < 0 ? "decreased" : "were unchanged"} {formatSigned(positioning.dShort)}; net changed {formatSigned(positioning.dNet)}</strong></p>
          </div>
          <p className="mt-2 leading-relaxed">{market.positioningAnalogs.summary}</p>
          {market.positioningAnalogs.scenario ? (
            <div className="mt-2 rounded-md border border-accent/35 bg-accent/5 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-accent">Historical scenario · not a forecast</p>
              <p className="mt-1 leading-relaxed text-fg">{market.positioningAnalogs.scenario}</p>
            </div>
          ) : null}
          {market.positioningAnalogs.middleRange ? (
            <div className="mt-2 grid gap-2 sm:grid-cols-4">
              <p className="rounded bg-bg-elevated p-2">Past cases<br /><strong className="text-fg">{market.positioningAnalogs.sampleSize}</strong></p>
              <p className="rounded bg-bg-elevated p-2">Price rose after 4 weeks<br /><strong className="text-fg">{market.positioningAnalogs.priceUpRate!.toFixed(0)}%</strong></p>
              <p className="rounded bg-bg-elevated p-2">Median 4-week move<br /><strong className="text-fg">{market.positioningAnalogs.medianFourWeekReturn! >= 0 ? "+" : ""}{market.positioningAnalogs.medianFourWeekReturn!.toFixed(2)}%</strong></p>
              <p className="rounded bg-bg-elevated p-2">Middle 50% of moves<br /><strong className="text-fg">{market.positioningAnalogs.middleRange.low >= 0 ? "+" : ""}{market.positioningAnalogs.middleRange.low.toFixed(2)}% to {market.positioningAnalogs.middleRange.high >= 0 ? "+" : ""}{market.positioningAnalogs.middleRange.high.toFixed(2)}%</strong></p>
            </div>
          ) : null}
          {market.positioningAnalogs.middleRange && market.currentPrice !== null ? (
            <p className="mt-2 rounded bg-bg-elevated p-2">Illustrative 4-week price band from current quote: <strong className="text-fg">{(market.currentPrice * (1 + market.positioningAnalogs.middleRange.low / 100)).toLocaleString(undefined, { maximumFractionDigits: 4 })} to {(market.currentPrice * (1 + market.positioningAnalogs.middleRange.high / 100)).toLocaleString(undefined, { maximumFractionDigits: 4 })}</strong></p>
          ) : null}
          {market.positioningAnalogs.matches.length ? (
            <details className="mt-2">
              <summary className="cursor-pointer text-fg">View all {market.positioningAnalogs.matches.length} historical matches</summary>
              <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                {market.positioningAnalogs.matches.map((match) => (
                  <li key={match.date} className="flex justify-between gap-3 rounded bg-bg-elevated px-2 py-1">
                    <span>{formatDate(match.date)} · {match.percentile.toFixed(0)}th percentile</span>
                    <strong className={match.fourWeekReturn >= 0 ? "text-bid" : "text-offer"}>
                      {match.fourWeekReturn >= 0 ? "+" : ""}{match.fourWeekReturn.toFixed(2)}% after 4 weeks
                    </strong>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          <p className="mt-2 leading-relaxed text-subtle">Percentile means where today’s net sits within its own history: low values are near the historical low; high values are near the historical high. Past examples must have the same net-long/net-short side and be within 12 percentile points; examples are spaced at least 13 weeks apart. The up-rate and middle range describe these past cases only; they are not validated odds or a forecast. A positive return means price rose; a negative return means it fell. The comparison does not require shorts to have increased in the past examples.</p>
        </div>
      ) : null}
      <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
        <p className="rounded-md bg-bg/50 p-2 text-muted">Non-commercial read for {pair} (quoted direction): <strong className="text-fg">{signal.institutional}</strong></p>
        <p className="rounded-md bg-bg/50 p-2 text-muted">Commercial hedge context for {pair} (quoted direction): <strong className="text-fg">{signal.commercialHedge}</strong></p>
      </div>
        </div>
      </details>
    </section>
  );
}

function ForcePanel({
  force,
  sequence,
}: {
  force: ForceOfPriceRead | null;
  sequence: MarketSequence | null;
}) {
  if (!force && !sequence) return null;
  return (
    <section className="rounded-lg border border-border bg-bg p-4">
      <p className="text-[11px] uppercase tracking-[0.14em] text-accent">Force of price</p>
      <p className="mt-1 text-xs leading-relaxed text-muted">
        Monthly and weekly trend, temporary force and momentum, derived from the weekly closes — the same row his report prints for every market.
      </p>
      {force ? (
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {[force.monthly, force.weekly].map((frame) => (
            <div key={frame.timeframe} className="min-w-0 rounded-md bg-bg-elevated p-3 text-xs shadow-[var(--shadow-border)]">
              <p className="text-[10px] uppercase tracking-wide text-subtle">{frame.timeframe === "monthly" ? "Monthly" : "Weekly"}</p>
              <dl className="mt-2 space-y-1">
                <div className="flex items-baseline justify-between gap-2"><dt className="text-muted">Trend</dt><dd className="font-mono text-fg">{frame.trend}</dd></div>
                <div className="flex items-baseline justify-between gap-2"><dt className="text-muted">Temp force</dt><dd className="font-mono text-fg">{frame.tempForce}</dd></div>
                <div className="flex items-baseline justify-between gap-2"><dt className="text-muted">Momentum</dt><dd className="font-mono text-fg">{frame.momentum} ({frame.momentumPercent >= 0 ? "+" : ""}{frame.momentumPercent.toFixed(1)}%)</dd></div>
              </dl>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-3 rounded-md bg-bg-elevated p-3 text-xs text-muted">Weekly price history is unavailable, so the force read cannot be computed for this market.</p>
      )}
      {force ? <p className="mt-3 text-sm leading-relaxed text-fg">{force.headline}. <span className="text-muted">{force.detail}</span></p> : null}
      {sequence ? (
        <div className="mt-3 rounded-md border border-border bg-bg-elevated p-3">
          <p className="text-[10px] uppercase tracking-wide text-subtle">Institutional sequence</p>
          <p className="mt-1 text-sm font-medium text-fg">{sequence.label}</p>
          <p className="mt-1 text-xs leading-relaxed text-muted">{sequence.detail}</p>
        </div>
      ) : null}
      <p className="mt-3 text-[11px] leading-relaxed text-subtle">
        Derived from price here; his published force row also weighs the positioning story. Use it as context — the entry still needs supply, demand and a weekly trend.
      </p>
    </section>
  );
}

function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "bid" | "offer";
}) {
  return (
    <div className="min-w-0 rounded-lg bg-bg p-3 shadow-[var(--shadow-border)]">
      <p className="text-[11px] uppercase tracking-wide text-subtle">{label}</p>
      <p
        className={
          tone === "bid"
            ? "mt-1 font-mono text-lg tabular text-bid"
            : tone === "offer"
              ? "mt-1 font-mono text-lg tabular text-offer"
              : "mt-1 font-mono text-lg tabular text-fg"
        }
      >
        {value}
      </p>
      {hint ? <p className="font-mono text-xs tabular text-muted">{hint}</p> : null}
    </div>
  );
}
