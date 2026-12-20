# COT Terminal

A Commitment of Traders (COT) positioning terminal. It reads the CFTC legacy
futures-only report, scores each market with the White Oak positioning method,
and pairs the read with live prices, price action, watchlists, saved zones and
push alerts.

- COT data: CFTC public reporting API (`src/lib/cot/cftc.server.ts`)
- Scoring: `src/lib/cot/white-oak.ts` (stance `strong-bid` … `strong-offer`)
- Prices: Yahoo Finance weekly/daily/hourly charts (`src/lib/cot/price.functions.ts`)
- Stack: TanStack Start, React 19, Tailwind v4, Better Auth, Postgres/Supabase

## Backtest

`scripts/backtest.mjs` answers one question: **does the app's stance actually
predict price?** It rebuilds the reading the app would have shown before every
historical report, then measures what the market did next.

```bash
node --experimental-strip-types scripts/backtest.mjs
node --experimental-strip-types scripts/backtest.mjs --horizon=13 --start=2010-01-01
node --experimental-strip-types scripts/backtest.mjs --symbols=EUR,XAU,ES --csv=backtest-reports/rows.csv
```

How a signal is simulated:

1. Every CFTC report is scored using only the prints visible at that report
   (`readingAt` in `src/lib/cot/backtest.ts`), with the same rules and cut points
   as `white-oak.ts`. Percentiles are point-in-time, so no future data leaks in.
2. The report dated Tuesday is only tradable after its Friday release, so the
   entry is the first weekly close on or after `release date = report + 3 days`.
3. The exit is the close `h` weeks later, for `h` in 1, 4, 13 and 26.
4. A bid stance scores `+1`, an offer stance `-1`, so the signed return is
   positive when the stance was right. USDxxx pairs are inverted to match the
   quote the app shows.

The report prints coverage, stance outcomes per horizon, four hypotheses and a
per-market breakdown, and writes `backtest-reports/latest.json`.

| Hypothesis | Passes when |
| --- | --- |
| H1: a directional stance predicts the next weeks | mean signed return ÷ standard error ≥ 1.96 on non-overlapping samples |
| H2: strong bid/offer beats plain bid/offer | Welch t of strong vs weak ≥ 1.96 |
| H3: the confluence score orders outcomes | Welch t of confluence 5 vs 0-2 ≥ 1.96 |
| H4: "COT context aligned" beats the other labels | Welch t of aligned vs the rest ≥ 1.96 |

Options: `--horizon=N` (4 by default), `--min-history=N` (26 reports; the app
needs 8), `--window=N` (trailing percentile window, 0 = all visible history),
`--start`, `--end`, `--symbols`, `--refresh`, `--csv`, `--json`.

Results are cached in `.backtest-cache/`; both that folder and
`backtest-reports/` are gitignored. A run reuses the cache unless you pass
`--refresh`, and falls back to it when a fetch fails.

The CFTC domain (`publicreporting.cftc.gov`) sits behind a WAF that refuses
some networks outright: `403 Forbidden` on every path, dataset query or portal
home alike, so the failure is not about the query. The production app hits the
same wall, which is why it sometimes renders "legacy feed unavailable" until a
retry gets through. If your network is blocked, run the fetch from one that is
not, or copy the `.backtest-cache/cot-*.json` file from such a run.

### Where the board's data comes from

`loadBoard` in `src/lib/cot/cftc.server.ts` never hands the page an empty board:

| Order | Source | When |
| --- | --- | --- |
| 1 | `live` | CFTC answered; reused for 5 minutes, then refetched |
| 2 | `cache` | The live fetch failed but a successful one is under 7 days old |
| 3 | `bundled` | Otherwise: `src/data/cot-fallback.json`, the full CFTC history packed by `scripts/pack-cot-fallback.mjs` |
| 4 | `unavailable` | Only if the bundled snapshot cannot be read at all |

The header pill names which one is showing, and the footer says so too. Push
alerts use `loadLiveBoard`, so a new-print notification is never sent from a
cached or bundled board. Live queries page past Socrata's 50,000-row limit, so
the percentiles are built on the full history rather than its newest slice.

### Why the statistics are point in time

Every historical figure is computed with the data that was visible at that
report. The "extreme retrace" panels (`positioning-history.ts`), the analog
search (`positioning-price-analogs.ts`) and the backtest (`backtest.ts`) all
share that rule. Before this, the percentile and the "is this an extreme" test
were derived from the whole series, so the newest print was counted among its
own historical extremes and the reported hit rates were inflated.

The dollar-complex read derives USD bias the same way for every FX future — a
long foreign-currency futures book is a stronger foreign currency and a weaker
dollar, with DXY the only direct dollar read. When that futures direction is
expressed as a USD-base spot pair (USDJPY, USDCAD, USDCHF or USDMXN), the quoted
pair direction reverses: a bid in the foreign-currency future maps to an offer
in the pair. CME's Japanese yen, Canadian dollar, Swiss franc and Mexican peso
contract-spec pages identify those futures as JPY/USD, CAD/USD, CHF/USD and
MXN/USD, respectively; White Oak's public USDJPY analyses discuss pair-side
short positioning and short covering as drivers of a move higher, but do not state
a universal inversion formula. The app therefore keeps the futures book intact
and translates it once when expressing a chart-pair signal. The same shared
conversion is used for displayed signals, chart-zone context and backtest returns;
these sources are in `white-oak-materials.ts`. The Yahoo price symbol table lives in
`instruments.ts` instead of being copied into four components, one of which had
drifted enough to blank the CAD and CHF charts. The open-interest read also
matches a report date to the last trading close on or before it, so a Tuesday
stamp no longer leaves it permanently "unavailable".

### What the backtest cannot see

- Stops, targets, slippage, commission and futures roll. Entries and exits are
  weekly closes.
- The zone, trendline and price-action reads, which need intraday bars and
  zones a trader mapped by hand.
- The app itself is deliberately descriptive: it says `WAIT` and asks for price
  confirmation, so a flat result bounds COT positioning, not the code.

## The White Oak reading

The app's reading follows Kevin Araujo / White Oak Trading University, and every
rule it implements is traceable to a public source in
`src/lib/cot/white-oak-materials.ts` (also shown in the app under **Sources**).

- **Non-commercials are the institutions**, read as long / short / total /
  % long / % short / net per report. Commercials are hedgers, read as inverse
  context. The trading signal carries `institutional` plus `commercialHedge`; the
  UI no longer calls the non-commercial book "speculators".
- **An extreme is a record and it is fuel**, not a reversal entry. The panels
  compare today's book with its own high and low as well as with a point-in-time
  percentile, and they say which one they are showing.
- **The sequence comes first**: accumulation → price expansion → profit taking →
  distribution → re-accumulation (`force-price.ts`, shown per instrument).
- **The force of price**: monthly and weekly trend / temporary force / momentum
  from the last confirmed swing high and low. When the timeframes disagree the
  read is to wait (`force-price.ts`; the "Force of price" tab and the detail panel).
- **Price confirms**: the default action is WAIT, and a trade label needs a saved
  zone, price inside it, the weekly trend in the zone's direction and a
  lower-timeframe trigger. His language ("a weekly uptrend has to form", "weekly
  supply has to be removed") is shown first; BOS/CHOCH is kept as execution detail.

### What the score excludes

Five inputs are deliberately outside the stance, because his public material
never makes them part of the COT call:

| Excluded from the score | Why | Where it still appears |
| --- | --- | --- |
| Change in exchange open interest | His report prints the group's own total size instead; no OI rule exists in any public source | "Open interest read (context only)" card |
| Retail / non-reportable crowd | Retail is a separate sentiment tool for him | "Retail divergence (separate tool)" card and a warning flag |
| Commercial extremes as contrarian weight | He calls an extreme fuel for profit taking, not a reversal | Commercial book confirms or counters by one point, as inverse context |
| Distribution / top-risk as a weighted setup | Two stretched books are his profit-taking context | "Distribution / top-risk context" checklist row and a flag |
| BOS/CHOCH | He asks for a weekly trend or removed weekly supply | Execution detail under the signal, plus "Weekly structure" line |

An extreme is also a record first: hitting the all-history high or low of the
institutional net now scores as his record extreme, with the percentile as the
fallback when it is not at a record. The confluence score is five checks, all on
the institutional and commercial books — retail and open interest are not counted
as agreement. A COT read is only ever `FORMING` or `WAITING`: nothing in this
app reads price, so it never reports a confirmed or expired thesis.
`backtest.ts` mirrors the same rules, so the backtest tests what the app shows.

The White Oak difference (`woDiff = institutional net − commercial net`) is this
app's own summary measure, and the guide says so rather than presenting it as a
published White Oak figure. Paid course content is not reproduced; only public
pages, posts and the sample report are quoted.

### Tests

```bash
node --experimental-strip-types --test src/lib/cot/backtest.test.ts
```

The suite pins the scoring rules against `white-oak.ts` (`score`, `stance`,
`woIndex` and each group index must match `analyzeInstrument` at every history
cut) and checks entry timing, sample independence and the statistics helpers.
