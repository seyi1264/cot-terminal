import { directionInPairQuote, USD_BASE_PAIRS } from "./instruments";
import type { InstrumentReport } from "./types";

export type BriefingItem = {
  report: InstrumentReport;
  kind: "shift" | "extreme" | "flow";
  label: string;
  detail: string;
  magnitude: number;
};

export function buildBriefing(reports: InstrumentReport[], limit = 5): BriefingItem[] {
  return reports
    .map((report) => {
      const quoteWoDiffChange = directionInPairQuote(report.pair, report.woDiffChange);
      const quoteIndex = USD_BASE_PAIRS.has(report.pair) ? 100 - report.woIndex : report.woIndex;
      const extreme = Math.max(quoteIndex, 100 - quoteIndex);
      const shift = Math.abs(report.woDiffChange);
      const flow = Math.abs(report.comm.dNet) + Math.abs(report.noncomm.dNet);

      if (extreme >= 90) {
        return {
          report,
          kind: "extreme" as const,
          label: "Extreme reading",
          detail: `Quoted-pair WO context is at the ${quoteIndex >= 50 ? "upper" : "lower"} end of its historical range (${quoteIndex.toFixed(0)}th percentile).`,
          magnitude: extreme + shift / 100_000,
        };
      }

      if (shift > 5_000) {
        return {
          report,
          kind: "shift" as const,
          label: "Largest weekly shift",
          detail: `Quoted-pair WO context ${quoteWoDiffChange >= 0 ? "rose" : "fell"} ${Math.abs(quoteWoDiffChange).toLocaleString()} contracts.`,
          magnitude: shift,
        };
      }

      return {
        report,
        kind: "flow" as const,
        label: "Active flow",
        detail: `${report.noncomm.flow.label}; commercials ${report.comm.flow.woLabel.toLowerCase()}.`,
        magnitude: flow,
      };
    })
    .sort((a, b) => b.magnitude - a.magnitude)
    .slice(0, limit);
}