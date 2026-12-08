/**
 * stats/askingMultiples.ts — asking prices and multiples across a list of
 * listings: medians, quartiles, asking ÷ SDE, asking ÷ revenue, by sector,
 * state, price band and trade.
 *
 * Rules (also in the `method` block of the output, so a report can state them):
 *   - disclosed point amounts only, one currency per run; ranges and
 *     "on request" are not amounts;
 *   - obvious cross-listings are counted once (same normalised title, same
 *     state, asking within 1%);
 *   - asking/SDE outside 0.5x–15x and asking/revenue outside 0.1x–15x are
 *     data errors and are trimmed (and counted);
 *   - a cell with fewer than 15 listings is not published (MIN_CELL);
 *   - aggregates only: no single listing appears in the output.
 */

import { parseMoneyText } from "../money.js";

export const MIN_CELL = 15;
export const SDE_MULTIPLE_BOUNDS: [number, number] = [0.5, 15];
export const REVENUE_MULTIPLE_BOUNDS: [number, number] = [0.1, 15];
/** Below this an "asking price" is a data error, not a price. */
export const MIN_ASKING = 1_000;

/** First segment of a category path (trimmed, lower-cased) → plain sector key. */
export const SECTORS: { labels: Record<string, string>; map: Record<string, string> } = {
  labels: {
    home_services: "Home services",
    healthcare: "Healthcare",
    food_beverage: "Food & beverage",
    business_services: "Business services",
    manufacturing: "Manufacturing",
    construction: "Construction",
    transport_logistics: "Transport & logistics",
    online: "Online businesses",
    retail: "Retail",
    professional_services: "Professional services",
    auto: "Automotive",
    other: "Other / unclassified",
  },
  map: {
    "home & garden": "home_services",
    "home services": "home_services",
    "services": "home_services",
    "service": "home_services",
    "health & medical": "healthcare",
    "healthcare": "healthcare",
    "food & beverage": "food_beverage",
    "restaurants": "food_beverage",
    "business service": "business_services",
    "business services": "business_services",
    "agency": "business_services",
    "manufacturing": "manufacturing",
    "chemicals": "manufacturing",
    "building & construction service": "construction",
    "building & construction": "construction",
    "construction": "construction",
    "moving, storage & delivery": "transport_logistics",
    "transportation": "transport_logistics",
    "internet related": "online",
    "ecommerce": "online",
    "e-commerce": "online",
    "saas": "online",
    "digital product": "online",
    "dropshipping": "online",
    "affiliate": "online",
    "display advertising": "online",
    "application": "online",
    "technology": "online",
    "retail": "retail",
    "retail stores": "retail",
    "other retail stores": "retail",
    "clothing & fashion": "retail",
    "pet stores & supplies": "retail",
    "home & office furniture": "retail",
    "professional service": "professional_services",
    "professional services": "professional_services",
    "financial": "professional_services",
    "financial services": "professional_services",
    "auto & automotive": "auto",
    "automotive": "auto",
  },
};

export const BANDS = [
  { key: "under_500k", label: "Under 500K", lo: 0, hi: 500_000 },
  { key: "500k_1m", label: "500K – 1M", lo: 500_000, hi: 1_000_000 },
  { key: "1m_2m", label: "1M – 2M", lo: 1_000_000, hi: 2_000_000 },
  { key: "2m_5m", label: "2M – 5M", lo: 2_000_000, hi: 5_000_000 },
  { key: "5m_plus", label: "5M and up", lo: 5_000_000, hi: Infinity },
] as const;

/*
 * Trades: a listing's TITLE and the start of its description are matched
 * against each trade's words IN THIS ORDER; the first trade that matches
 * wins, one trade per listing. Order matters: "pool" before "landscaping"
 * (pool & landscape companies), "fire" before "security" (fire & security
 * firms), "septic" before "plumbing". Keep the words specific: "pest" not
 * "control". Word starts are respected, so "pest" does not match "Budapest".
 */
export const TRADES: readonly (readonly [string, string, readonly string[]])[] = [
  ["fire-life-safety", "Fire & life safety", ["fire protection", "fire alarm", "fire sprinkler", "fire suppression", "life safety", "fire extinguisher", "fire safety", "fire & security", "fire and security"]],
  ["elevator", "Elevator", ["elevator", "escalator"]],
  ["septic", "Septic", ["septic", "cesspool"]],
  ["water-treatment", "Water treatment", ["water treatment", "water softener", "water purification", "water filtration", "reverse osmosis"]],
  ["pool", "Pool", ["pool service", "pool cleaning", "pool maintenance", "pool construction", "pool builder", "pool and spa", "pool & spa", "swimming pool", "pool company", "pool route"]],
  ["pond", "Pond & water features", ["pond", "water feature", "water garden", "koi"]],
  ["golf-turf", "Golf & turf", ["golf course", "turf", "sod farm", "artificial grass", "synthetic grass", "putting green"]],
  ["dock-marine", "Dock & marine", ["dock builder", "boat dock", "dock and seawall", "seawall", "marine construction", "marina", "boat lift"]],
  ["hvac", "HVAC", ["hvac", "heating and air", "heating & air", "heating and cooling", "heating & cooling", "air conditioning", "a/c and heating", "furnace", "heating, ventilation"]],
  ["plumbing", "Plumbing", ["plumbing", "plumber", "drain cleaning", "water heater"]],
  ["electrical", "Electrical", ["electrical contractor", "electrical services", "electrical contracting", "electrician", "electrical company", "electrical business"]],
  ["power", "Power & generators", ["generator", "backup power", "solar installation", "solar installer", "solar company", "ev charging"]],
  ["low-voltage", "Low voltage", ["low voltage", "low-voltage", "structured cabling", "audio visual", "audio/visual", "av integration", "home automation", "smart home", "cabling"]],
  ["security", "Security", ["security system", "alarm company", "alarm system", "security integrator", "surveillance", "access control", "cctv", "security guard", "security services", "security company", "locksmith"]],
  ["automation", "Automation & controls", ["industrial automation", "building automation", "controls integrator", "control systems", "robotics", "plc"]],
  ["roofing", "Roofing", ["roofing", "roofer", "roof repair", "roof replacement"]],
  ["restoration", "Restoration", ["damage restoration", "property restoration", "water restoration", "contents restoration", "restoration business", "restoration company", "restoration franchise", "restoration services", "restoration contractor", "water damage", "fire damage", "mold remediation", "mold removal", "disaster recovery", "biohazard"]],
  ["paving", "Paving & asphalt", ["paving", "asphalt", "sealcoating", "seal coating", "striping", "concrete contractor", "concrete company", "concrete business"]],
  ["fence", "Fence", ["fence", "fencing"]],
  ["garage-doors", "Garage doors", ["garage door", "overhead door"]],
  ["tree-service", "Tree service", ["tree service", "tree care", "tree removal", "tree trimming", "arborist"]],
  ["pest-control", "Pest control", ["pest control", "pest management", "exterminat", "termite", "mosquito", "wildlife removal", "bed bug"]],
  ["landscaping", "Landscaping", ["landscap", "lawn care", "lawn maintenance", "lawn service", "hardscap", "snow removal", "grounds maintenance"]],
  ["drilling-irrigation", "Drilling & irrigation", ["well drilling", "water well", "irrigation", "sprinkler system"]],
  ["waste", "Waste & recycling", ["waste", "recycling", "dumpster", "junk removal", "junk hauling", "waste hauling", "scrap metal", "portable toilet", "roll-off", "roll off"]],
  ["mep", "MEP contracting", ["mechanical contractor", "mechanical contracting", "mep", "mechanical, electrical", "sheet metal", "piping contractor", "pipefitt"]],
  ["engineering", "Engineering firms", ["engineering firm", "engineering services", "engineering company", "civil engineering", "structural engineering", "engineering consult", "surveying", "land survey"]],
  ["msp", "MSP / IT services", ["managed service provider", "managed services", "managed it", "it services", "it support", "it consulting", "msp", "it company", "cybersecurity", "network services", "it solutions", "help desk"]],
  ["data-center", "Data center", ["data center", "datacenter", "colocation", "web hosting", "hosting provider"]],
  ["accounting", "Accounting & CPA", ["cpa", "accounting firm", "accounting practice", "bookkeeping", "tax practice", "tax preparation", "tax service", "accounting and tax", "accounting & tax", "accounting services"]],
  ["insurance", "Insurance agencies", ["insurance agency", "insurance brokerage", "insurance book", "insurance practice", "p&c agency"]],
  ["property-management", "Property management", ["property management", "hoa management", "association management", "vacation rental management", "short-term rental management"]],
  ["fleet-towing", "Fleet & towing", ["towing", "tow truck", "roadside assistance", "fleet services", "fleet maintenance", "truck repair", "fleet repair"]],
  ["auto-repair", "Auto repair", ["auto repair", "automotive repair", "auto service", "mechanic shop", "collision", "body shop", "auto body", "transmission", "tire shop", "tire and auto", "oil change", "lube", "brake", "muffler", "car repair", "auto care", "smog"]],
  ["medical", "Medical practices", ["medical practice", "physician practice", "dental practice", "dental office", "dentist", "chiropractic", "physical therapy", "urgent care", "optometry", "dermatology", "pediatric", "family practice", "primary care", "med spa", "medspa", "medical spa", "veterinary", "orthodont", "podiatr", "home health", "home care agency", "clinic"]],
  ["pet-services", "Pet services", ["pet grooming", "dog grooming", "dog daycare", "doggy daycare", "pet boarding", "dog boarding", "kennel", "pet store", "pet supply", "dog training", "pet sitting", "pet services", "pet care"]],
  ["agriculture", "Agriculture", ["tree farm", "family farm", "farm business", "farm for sale", "farm and ranch", "cattle ranch", "orchard", "plant nursery", "tree nursery", "greenhouse", "vineyard", "agricultur", "cattle", "dairy farm", "hydroponic"]],
];
const TRADE_RES = TRADES.map(
  ([key, , words]) =>
    [key, new RegExp("(?:^|[^a-z])(?:" + words.map((w) => w.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join("|") + ")", "i")] as const,
);
export const TRADE_LABELS: Record<string, string> = Object.fromEntries(TRADES.map(([k, l]) => [k, l]));

/**
 * The title is tried first (every trade, in order), then the first 300
 * characters of the description: a title says what the business IS; a
 * description mentions what it also does.
 */
export function tradeOf(title: unknown, description: unknown): string | null {
  for (const text of [String(title ?? ""), String(description ?? "").slice(0, 300)]) {
    for (const [key, re] of TRADE_RES) if (re.test(text)) return key;
  }
  return null;
}

export function sectorOf(rawPath: unknown): string {
  const first = String(rawPath ?? "").split(">")[0].trim().toLowerCase();
  return SECTORS.map[first] ?? "other";
}

export interface Quartiles { q1: number; median: number; q3: number }

/** Linear interpolation between order statistics (a spreadsheet's QUARTILE.INC). */
export function quartiles(values: number[]): Quartiles | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const at = (p: number) => {
    const i = (v.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
    return v[lo] + (v[hi] - v[lo]) * (i - lo);
  };
  return { q1: at(0.25), median: at(0.5), q3: at(0.75) };
}

export function median(values: number[]): number | null {
  return quartiles(values)?.median ?? null;
}

// ---------------------------------------------------------------------- rows

/** One listing as the statistics see it. Amounts in whole major units; null = not disclosed. */
export interface StatsRow {
  title: string;
  description: string | null;
  /** "US-FL", or just "FL" when the country is not known. */
  region: string | null;
  category: string | null;
  source: string | null;
  firstSeen: Date | null;
  asking: number | null;
  sde: number | null;
  revenue: number | null;
}

const normTitle = (t: unknown) => String(t ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * The same business listed in two places: same normalised title, same
 * state, asking within 1%. First seen wins.
 */
export function dedupe<T extends Pick<StatsRow, "title" | "region" | "asking" | "firstSeen">>(rows: T[]): T[] {
  const time = (r: T) => (r.firstSeen ? r.firstSeen.getTime() : Number.POSITIVE_INFINITY);
  const sorted = rows.map((r, i) => [r, i] as const).sort((a, b) => time(a[0]) - time(b[0]) || a[1] - b[1]).map(([r]) => r);
  const kept: T[] = [];
  const seen = new Map<string, T[]>();
  for (const r of sorted) {
    const k = `${normTitle(r.title)}|${r.region ?? ""}`;
    const prior = seen.get(k) ?? [];
    const dup = prior.some(
      (p) =>
        (p.asking == null && r.asking == null) ||
        (p.asking != null && r.asking != null && Math.abs(p.asking - r.asking) <= 0.01 * Math.max(p.asking, r.asking)),
    );
    if (dup) continue;
    prior.push(r);
    seen.set(k, prior);
    kept.push(r);
  }
  return kept;
}

const day = (d: Date) => d.toISOString().slice(0, 10);
const round = (x: number, places: number) => Math.round(x * 10 ** places) / 10 ** places;

export interface MoneyStats { n: number; q1: number; median: number; q3: number }
export interface MultipleStats extends MoneyStats { trimmed: number }
export interface Cell {
  n: number;
  n_with_asking: number;
  /** null = fewer than MIN_CELL listings: not published. */
  asking: MoneyStats | null;
  sde_multiple: MultipleStats | null;
  revenue_multiple: MultipleStats | null;
  sde_disclosed_share: number | null;
}
export type GroupRow = { key: string; label: string } & Cell;
export type TradeRow = GroupRow | { key: string; label: string; n: number; suppressed: true };
export interface Tables {
  overall: Cell;
  by_sector: GroupRow[];
  by_state: GroupRow[];
  by_band: GroupRow[];
  by_trade: TradeRow[];
}

function moneyStats(values: number[]): MoneyStats | null {
  const q = quartiles(values);
  if (!q || values.length < MIN_CELL) return null;
  return { n: values.length, q1: Math.round(q.q1), median: Math.round(q.median), q3: Math.round(q.q3) };
}

function multipleStats(rows: StatsRow[], denom: "sde" | "revenue", bounds: [number, number]): MultipleStats | null {
  const all = rows
    .filter((r) => r.asking != null && r[denom] != null && r[denom]! > 0)
    .map((r) => r.asking! / r[denom]!);
  const kept = all.filter((m) => m >= bounds[0] && m <= bounds[1]);
  const q = quartiles(kept);
  if (!q || kept.length < MIN_CELL) return null;
  return { n: kept.length, trimmed: all.length - kept.length, q1: round(q.q1, 2), median: round(q.median, 2), q3: round(q.q3, 2) };
}

function cell(rows: StatsRow[]): Cell {
  const asking = rows.filter((r) => r.asking != null).map((r) => r.asking!);
  const withSde = rows.filter((r) => r.sde != null).length;
  return {
    n: rows.length,
    n_with_asking: asking.length,
    asking: moneyStats(asking),
    sde_multiple: multipleStats(rows, "sde", SDE_MULTIPLE_BOUNDS),
    revenue_multiple: multipleStats(rows, "revenue", REVENUE_MULTIPLE_BOUNDS),
    sde_disclosed_share: rows.length ? round(withSde / rows.length, 4) : null,
  };
}

/** A published group row needs n >= MIN_CELL. */
function groupRows(
  rows: StatsRow[],
  keyOf: (r: StatsRow) => string | null,
  labelOf: (k: string) => string,
  limit?: number,
): GroupRow[] {
  const groups = new Map<string, StatsRow[]>();
  for (const r of rows) {
    const k = keyOf(r);
    if (k == null) continue;
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }
  let out = [...groups]
    .filter(([, g]) => g.length >= MIN_CELL)
    .map(([key, g]) => ({ key, label: labelOf(key), ...cell(g) }));
  out.sort((a, b) => b.n - a.n || a.key.localeCompare(b.key));
  if (limit) out = out.slice(0, limit);
  return out;
}

function bandOf(r: StatsRow): string | null {
  if (r.asking == null) return null;
  return BANDS.find((b) => r.asking! >= b.lo && r.asking! < b.hi)?.key ?? null;
}

function tables(rows: StatsRow[]): Tables {
  const overall = cell(rows);
  const by_sector = groupRows(rows, (r) => sectorOf(r.category), (k) => SECTORS.labels[k]);
  const by_state = groupRows(rows, (r) => r.region, (k) => k.replace(/^[A-Z]{2}-/, ""), 12);
  const by_band = groupRows(rows, bandOf, (k) => BANDS.find((b) => b.key === k)!.label);
  by_band.sort((a, b) => BANDS.findIndex((x) => x.key === a.key) - BANDS.findIndex((x) => x.key === b.key));
  // Trades: every trade is listed with its n (a reader can see "fewer than
  // 15 listings"); the statistics exist only from MIN_CELL.
  const byTrade = new Map<string, StatsRow[]>(TRADES.map(([k]) => [k, []]));
  for (const r of rows) {
    const t = tradeOf(r.title, r.description);
    if (t) byTrade.get(t)!.push(r);
  }
  const by_trade: TradeRow[] = TRADES.map(([key, label]) => {
    const g = byTrade.get(key)!;
    return g.length >= MIN_CELL ? { key, label, ...cell(g) } : { key, label, n: g.length, suppressed: true as const };
  }).sort((a, b) => b.n - a.n || a.key.localeCompare(b.key));
  return { overall, by_sector, by_state, by_band, by_trade };
}

// --------------------------------------------------------------------- input

export interface AskingMultiplesOptions {
  /** The "today" of the report (Date or ISO string). Default: now. Pass it for reproducible output. */
  asOf?: Date | string;
  /** The one currency this run counts. Default "USD". */
  currency?: string;
}

function amount(v: unknown, rowCurrency: string, runCurrency: string): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") {
    // 0 is a blank field, never a real amount.
    if (!Number.isFinite(v) || v === 0) return null;
    return rowCurrency === runCurrency ? v : null;
  }
  if (typeof v !== "string") return null;
  // A blank CSV cell is "not disclosed", never 0.
  const parsed = parseMoneyText(v, { currencyHint: rowCurrency });
  if (parsed.kind !== "amount" || parsed.currency !== runCurrency) return null;
  const n = Number(parsed.amountMinor) / 100;
  return n === 0 ? null : n;
}

const str = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
};

/**
 * Listing JSON (the same friendly shape `scoreListing` takes, plus optional
 * `source` and `firstSeen`) or parsed CSV rows → statistics rows.
 */
export function toStatsRows(listings: unknown[], runCurrency = "USD"): { rows: StatsRow[]; otherCurrency: number } {
  let otherCurrency = 0;
  const rows = listings.map((raw, i): StatsRow => {
    if (!raw || typeof raw !== "object") throw new Error(`listings[${i}] is not an object`);
    const l = raw as Record<string, unknown>;
    const rowCurrency = (str(l.currency) ?? runCurrency).toUpperCase();
    if (rowCurrency !== runCurrency) otherCurrency++;
    const country = str(l.country)?.toUpperCase() ?? null;
    const state = str(l.state)?.toUpperCase() ?? null;
    const region = !state ? null : /^[A-Z]{2}-/.test(state) ? state : country ? `${country}-${state}` : state;
    const seen = str(l.firstSeen ?? l.first_seen ?? l.first_seen_at);
    const firstSeen = seen ? new Date(seen) : null;
    if (firstSeen && Number.isNaN(firstSeen.getTime())) throw new Error(`listings[${i}].firstSeen is not a date: ${seen}`);
    return {
      title: str(l.title) ?? "",
      description: str(l.description),
      region,
      category: str(l.category),
      source: str(l.source),
      firstSeen,
      asking: amount(l.askingPrice ?? l.asking_price ?? l.asking, rowCurrency, runCurrency),
      sde: amount(l.sde, rowCurrency, runCurrency),
      revenue: amount(l.revenue, rowCurrency, runCurrency),
    };
  });
  return { rows, otherCurrency };
}

// ---------------------------------------------------------------------- main

export interface AskingMultiplesResult {
  as_of: string;
  currency: string;
  window: {
    trailing_90: { from: string; to: string };
    all_time: { from: string | null; to: string };
  };
  method: Record<string, unknown>;
  n_listings_raw: number;
  n_asking_data_errors: number;
  n_other_currency: number;
  n_listings: number;
  n_cross_listings_removed: number;
  n_without_date: number;
  sources: { key: string; n: number }[];
  windows: { trailing_90: Tables; all_time: Tables };
}

/** Statistics over rows already in StatsRow form. */
export function computeStats(
  rawRows: StatsRow[],
  { now = new Date(), currency = "USD", otherCurrency = 0 }: { now?: Date; currency?: string; otherCurrency?: number } = {},
): AskingMultiplesResult {
  const priced = rawRows.map((r) => (r.asking != null && r.asking < MIN_ASKING ? { ...r, asking: null } : r));
  const rows = dedupe(priced);
  const from90 = new Date(now.getTime() - 90 * 86_400_000);
  const recent = rows.filter((r) => r.firstSeen && r.firstSeen >= from90);
  const dated = rows.filter((r) => r.firstSeen).map((r) => r.firstSeen!.getTime());
  const firstSeen = dated.length ? new Date(dated.reduce((a, b) => Math.min(a, b))) : null;
  const counts = new Map<string, number>();
  for (const r of rows) if (r.source) counts.set(r.source, (counts.get(r.source) ?? 0) + 1);
  const sources = [...counts].map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n || a.key.localeCompare(b.key));

  return {
    as_of: now.toISOString(),
    currency,
    window: {
      trailing_90: { from: day(from90), to: day(now) },
      all_time: { from: firstSeen ? day(firstSeen) : null, to: day(now) },
    },
    method: {
      source: "The listings you supplied. This is your sample, not the whole market.",
      window_field: "firstSeen (the day you first saw the listing). Listings with no date count in all_time only.",
      amounts: `Disclosed point amounts in ${currency} only. Ranges, 'on request', blanks, zeros and other currencies are not counted as amounts.`,
      min_asking: MIN_ASKING,
      dedupe_rule: "A listing with the same normalised title, the same state and an asking price within 1% of one already counted is a cross-listing and is counted once (first seen wins).",
      trades: "A listing's title is matched against each trade's words in a fixed priority order, then the first 300 characters of its description; the first trade that matches wins, so one listing counts in at most one trade. Every trade is listed with its count; the statistics exist only from the minimum cell size.",
      sectors: "The first segment of each listing's category path, mapped to twelve plain sectors; unknown categories and listings with no category are 'Other / unclassified'.",
      multiples: "Asking price divided by the listing's stated SDE (seller's discretionary earnings) or gross revenue, each on the listings that disclose both.",
      sde_multiple_bounds: SDE_MULTIPLE_BOUNDS,
      revenue_multiple_bounds: REVENUE_MULTIPLE_BOUNDS,
      trimming: "Multiples outside the bounds are treated as data errors and left out; the count left out is `trimmed` on each cell.",
      statistic: "Medians and quartiles with linear interpolation (spreadsheet QUARTILE.INC). Never means: one very large listing would move them.",
      min_cell: MIN_CELL,
      suppression: `Any cell with fewer than ${MIN_CELL} listings is not published.`,
      not_published: "Individual listings never appear in the output: aggregates only.",
      caveat: "These are ASKING prices and asking multiples, not what businesses sold for.",
    },
    n_listings_raw: rawRows.length,
    n_asking_data_errors: rawRows.filter((r) => r.asking != null && r.asking < MIN_ASKING).length,
    n_other_currency: otherCurrency,
    n_listings: rows.length,
    n_cross_listings_removed: rawRows.length - rows.length,
    n_without_date: rows.filter((r) => !r.firstSeen).length,
    sources,
    windows: { trailing_90: tables(recent), all_time: tables(rows) },
  };
}

/**
 * Asking prices and multiples across a list of listings.
 *
 * `listings` is an array of friendly listing objects (title, state,
 * category, askingPrice, sde, revenue, optional source and firstSeen) — the
 * shape `scoreListing` takes — or rows parsed from a CSV with those columns.
 */
export function askingMultiples(listings: unknown[], opts: AskingMultiplesOptions = {}): AskingMultiplesResult {
  if (!Array.isArray(listings)) throw new Error("askingMultiples needs an array of listings");
  const currency = (opts.currency ?? "USD").toUpperCase();
  const now = opts.asOf === undefined ? new Date() : new Date(opts.asOf);
  if (Number.isNaN(now.getTime())) throw new Error(`asOf is not a date: ${String(opts.asOf)}`);
  const { rows, otherCurrency } = toStatsRows(listings, currency);
  return computeStats(rows, { now, currency, otherCurrency });
}
