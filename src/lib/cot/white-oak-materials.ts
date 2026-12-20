/**
 * Kevin Araujo / White Oak materials plus official contract references for
 * currency-pair quote conversion, with the rule each source supports.
 *
 * Everything below was read from the linked page. The rules the app codes are
 * the ones marked `rule: true`; the rest is the reading order and the context
 * that keeps the app honest about what does and does not count as a signal.
 */

export type MaterialSource = {
  id: string;
  title: string;
  kind: "teaching" | "source" | "report" | "social";
  url: string;
  /** What this source actually says, in his words where possible. */
  quote: string;
  /** What the app does with it. */
  use: string;
  /** True when the quote is one of the rules the app implements. */
  rule: boolean;
};

export const WHITEOAK_SOURCES: MaterialSource[] = [
  {
    id: "level-one",
    title: "Level One — True Market Analysis",
    kind: "teaching",
    url: "https://www.whiteoakfx.com/level-one",
    quote: "The CoT report data is provided to us by means of the CFTC which shows us the positions held by the largest institutions in the markets. The problem is the vast majority of traders have been misinformed of how to use it.",
    use: "The app reads the non-commercial book as the institutional book and says so; commercials are hedgers, not 'speculators'.",
    rule: true,
  },
  {
    id: "level-one-sherlock",
    title: "Level One — The Sherlock Analysis Process",
    kind: "teaching",
    url: "https://www.whiteoakfx.com/level-one",
    quote: "with every area of buying that the institutions do it reveals a story and when you follow along the story line it will continue to reveal incredible information.",
    use: "The board leads with the storyline (where positioning has been, what changed, what price did) before any label. This is what the 'Follow the storyline before the signal' panel is.",
    rule: true,
  },
  {
    id: "level-two-spreadsheet",
    title: "Level Two — The CFTC Data Spreadsheet",
    kind: "teaching",
    url: "https://www.whiteoakfx.com/level-two",
    quote: "The spreadsheet will reveal to you the moves being made by the institutions. You'll see how they enter into trades and how they exit them. You'll know when they will exit their positions before they do it!",
    use: "Institutional long / short / total / % long / % short / net per report, with the weekly change. The app now shows these five numbers per market.",
    rule: true,
  },
  {
    id: "level-two-trends",
    title: "Level Two — Institutional Trends",
    kind: "teaching",
    url: "https://www.whiteoakfx.com/level-two",
    quote: "You'll learn what makes a trend and when does that trend end. Retail traders have been taught many methods for establishing a trend and they are simply incorrect.",
    use: "Trend is taken from the last confirmed swing high and low, not a moving average: a close beyond the last swing high is an up trend, beyond the last swing low is a down trend.",
    rule: true,
  },
  {
    id: "level-three",
    title: "Level Three — The Force of Price",
    kind: "teaching",
    url: "https://www.whiteoakfx.com/level-three",
    quote: "the forces that come into play are the most important reasons why price moves up and down. Knowing which forces have been put into play will reveal the trajectory of price and it's eventual destination.",
    use: "Every market gets a monthly and a weekly line of trend / temporary force / momentum, the same shape as the 'Force of Price' row in the Araujo Report.",
    rule: true,
  },
  {
    id: "level-three-sequence",
    title: "Level Three — The Market Sequence",
    kind: "teaching",
    url: "https://www.whiteoakfx.com/level-three",
    quote: "the markets have a very predicable way of moving and since we know this to be true we can anticipate the moves that are expected based on what the current dynamics of the charts are.",
    use: "The institutional sequence — accumulation, expansion, profit taking, distribution, re-accumulation — is read from positioning plus price location, never from positioning alone.",
    rule: true,
  },
  {
    id: "level-three-risk",
    title: "Level Three — Risk and waiting",
    kind: "teaching",
    url: "https://www.whiteoakfx.com/level-three",
    quote: "Anyone can have a good year and bring in those returns but PROFESSIONAL INVESTORS with BIG money want someone who is consistent. Someone who knows when to strike and when to sit on the sidelines and avoid large loses.",
    use: "The app's default action stays WAIT; a trade label requires the COT read, a saved zone, price inside it and a confirmed reaction.",
    rule: true,
  },
  {
    id: "report-sample",
    title: "The Araujo Report — sample issue (3 September 2019)",
    kind: "report",
    url: "https://99ac88cf-74ea-48cd-b34a-f802522de0b6.filesusr.com/ugd/3c818e_40bbd4f81e85426eb5f0c63da830891e.pdf",
    quote: "GOLD: Institutional traders have a VERY STRONG BULLISH SENTIMENT. Force of Price — Mn Temp force is down / Trend up; Wk Temp force is down / Trend up.",
    use: "The layout the app mirrors: sentiment headline, per-timeframe force row, the non-commercial table, and an overview that names the supply area and the expected profit taking.",
    rule: true,
  },
  {
    id: "post-gold-storyline",
    title: "Gold CFTC data reveals continued profit taking",
    kind: "source",
    url: "https://www.whiteoakfx.com/post/gold-cftc-data-reveals-continued-profit-taking-follow-the-storyline-before-the-signal",
    quote: "You have to follow the STORYLINE. It's not enough to look at one week's CFTC numbers and immediately decide that it's time to trade.",
    use: "One report is never a signal. The app shows where the book has been and requires price confirmation before any trade label.",
    rule: true,
  },
  {
    id: "post-gold-waiting",
    title: "Gold CFTC data — \"sometimes the best trade is waiting\"",
    kind: "source",
    url: "https://www.whiteoakfx.com/post/gold-cftc-data-reveals-continued-profit-taking-follow-the-storyline-before-the-signal",
    quote: "SOMETIMES THE BEST TRADE IS WAITING. There is no need to force a position simply because we are looking at the charts.",
    use: "Copied into the white-oak principle card and repeated in the neutral state of every instrument.",
    rule: true,
  },
  {
    id: "post-sequence",
    title: "The secret to knowing when institutions take profits",
    kind: "source",
    url: "https://www.whiteoakfx.com/post/the-secret-to-knowing-when-institutions-take-profits-a-revolutionary-new-trading-method",
    quote: "Institutions don't simply buy and sell once. They accumulate. They push price higher. They take profits. They wait. They re-accumulate. And then potentially drive the next move.",
    use: "The five sequence stages in the instrument detail panel, each with the question he asks instead: what are the institutions doing with their position?",
    rule: true,
  },
  {
    id: "post-banks-short",
    title: "The banks are extremely short — what could this mean for the markets?",
    kind: "source",
    url: "https://www.whiteoakfx.com/post/the-banks-are-extremely-short-what-could-this-mean-for-the-markets",
    quote: "Institutional short positions reached approximately 374,000 contracts, exceeding previous extremes.",
    use: "The app compares today's book with its own record high and low, not only with a percentile.",
    rule: true,
  },
  {
    id: "post-shorts-maxed",
    title: "Shorts maxed out — AUDUSD and EURUSD",
    kind: "source",
    url: "https://www.whiteoakfx.com/post/cftc-data-is-flashing-a-warning-audusd-eurusd-shorts-maxed-out-what-comes-next",
    quote: "WATCH THE CHARTS. THEN LET PRICE CONFIRM THE STORY.",
    use: "The rule the trigger logic encodes: positioning gives the story, price gives the entry.",
    rule: true,
  },
  {
    id: "post-usdjpy-positioning",
    title: "USDJPY profit taking — is gold next?",
    kind: "source",
    url: "https://www.whiteoakfx.com/post/the-latest-cftc-data-is-revealing-usdjpy-profit-taking-is-gold-next",
    quote: "Extreme long positioning was followed by significant profit taking and a sharp move lower.",
    use: "Shows White Oak describing positioning in the quoted USDJPY market; the app separately translates the underlying JPY-futures direction into the opposite USDJPY quote direction.",
    rule: false,
  },
  {
    id: "post-usd-pairs-update",
    title: "CFTC update — positioning across the major currency pairs",
    kind: "source",
    url: "https://www.whiteoakfx.com/post/it-s-finally-happening-must-watch-cftc-update-gold-eurusd-nasdaq",
    quote: "USDJPY: Institutional short positions remain extremely aggressive ... potential for short covering to fuel another move higher.",
    use: "Public pair-side example relevant to how the app translates the currency-futures sign into its USDJPY chart quote; still requires price, supply and demand confirmation.",
    rule: false,
  },
  {
    id: "cme-jpy-futures-quote",
    title: "Japanese yen futures contract specs",
    kind: "source",
    url: "https://www.cmegroup.com/markets/fx/g10/japanese-yen/specs",
    quote: "Japanese Yen Futures JPY/USD Contract Specs — CME Group",
    use: "CME quotes JPY futures as JPY/USD; the USDJPY chart is the reciprocal quote, so JPY-futures direction reverses for pair-side signals.",
    rule: true,
  },
  {
    id: "cme-cad-futures-quote",
    title: "Canadian dollar futures contract specs",
    kind: "source",
    url: "https://www.cmegroup.com/markets/fx/g10/canadian-dollar/specs",
    quote: "Canadian Dollar Futures CAD/USD Contract Specs — CME Group",
    use: "CME quotes CAD futures as CAD/USD; the USDCAD chart is the reciprocal quote, so CAD-futures direction reverses for pair-side signals.",
    rule: true,
  },
  {
    id: "cme-chf-futures-quote",
    title: "Swiss franc futures contract specs",
    kind: "source",
    url: "https://www.cmegroup.com/markets/fx/g10/swiss-franc/specs",
    quote: "Swiss Franc Futures CHF/USD Contract Specs — CME Group",
    use: "CME quotes CHF futures as CHF/USD; the USDCHF chart is the reciprocal quote, so CHF-futures direction reverses for pair-side signals.",
    rule: true,
  },
  {
    id: "cme-mxn-futures-quote",
    title: "Mexican peso futures contract specs",
    kind: "source",
    url: "https://www.cmegroup.com/markets/fx/emerging-market/mexican-peso/specs",
    quote: "Mexican Peso Futures MXN/USD Contract Specs — CME Group",
    use: "CME quotes MXN futures as MXN/USD; the USDMXN chart is the reciprocal quote, so MXN-futures direction reverses for pair-side signals.",
    rule: true,
  },
  {
    id: "site-blog-cftc",
    title: "CFTC category — every weekly post",
    kind: "source",
    url: "https://www.whiteoakfx.com/blog/categories/_cftc",
    quote: "The weekend read of the CFTC report across gold, oil, the dollar and the majors.",
    use: "The reading list for the week-to-week storyline behind the numbers.",
    rule: false,
  },
  {
    id: "cftc-analysis",
    title: "CFTC report analysis (members)",
    kind: "source",
    url: "https://www.whiteoakfx.com/cftc-report-analysis",
    quote: "The Araujo Report is published each weekend for members.",
    use: "Where the full report lives; this app is the free reading of the same report.",
    rule: false,
  },
  {
    id: "youtube",
    title: "YouTube — The Best Supply & Demand Trading (@WhiteOakFX)",
    kind: "social",
    url: "https://www.youtube.com/@WhiteOakFX",
    quote: "Weekly CFTC videos and live market analysis.",
    use: "Video walkthroughs of the same reads.",
    rule: false,
  },
  {
    id: "youtube-playlist",
    title: "CFTC analysis playlist",
    kind: "social",
    url: "https://www.youtube.com/playlist?list=PL_436UN8EbKM_MZhEBbvBhXVi1JqZ2JDo",
    quote: "A running archive of historical CFTC analysis.",
    use: "The best place to see the sequence and force language applied week after week.",
    rule: false,
  },
  {
    id: "x",
    title: "X — @WhiteOakFX",
    kind: "social",
    url: "https://x.com/WhiteOakFX",
    quote: "So important to realize when the force of price is with you and when it's not.",
    use: "Short-form version of the same read.",
    rule: false,
  },
  {
    id: "telegram",
    title: "Free Telegram — supply and demand forex trading",
    kind: "social",
    url: "https://t.me/supplydemandforextrading",
    quote: "Free market updates between reports.",
    use: "Day-to-day context between Friday prints.",
    rule: false,
  },
];

/** The order he teaches them in, which is the order the drawer shows. */
export const WHITEOAK_READING_ORDER = [
  { step: "Institutional positioning", detail: "Read the non-commercial long, short, total, % long and % short per report. This is the book that moves price." },
  { step: "The story so far", detail: "Where has the book been, what changed this week, and what did price do while it changed." },
  { step: "Extremes and the record", detail: "Compare with the record high and low of the book, not only today's range. Extremes are fuel for profit taking, not an entry." },
  { step: "The force of price", detail: "Read the monthly and weekly trend, temporary force and momentum. When they disagree, there is no signal." },
  { step: "Supply and demand", detail: "Find the area where institutions last turned price. That area, not the COT number, gives the entry." },
  { step: "Wait for price", detail: "A weekly trend has to form, or weekly supply has to be removed. Until then, the trade is to wait." },
] as const;

export const WHITEOAK_RULES = [
  "Non-commercials are the institutions; commercials are hedgers read as inverse context.",
  "An extreme is a record or near-record, and it is fuel for profit taking rather than a reversal signal.",
  "Positioning never enters a trade on its own: price has to form a weekly trend or remove weekly supply first.",
  "The sequence is accumulation, expansion, profit taking, distribution, re-accumulation. Name the stage before naming a trade.",
  "If the monthly and weekly force disagree, the answer is to wait.",
] as const;
