/**
 * taxonomy.ts — canonical business sectors.
 *
 * Buy boxes and scoring speak ONLY in these canonical slugs. A listing's own
 * category wording ("Building & Construction Service > HVAC") is mapped into
 * them with `mapRawSector`, and the raw wording is kept on the listing, so no
 * single site's vocabulary becomes everyone's.
 */

export const CANONICAL_SECTORS = [
  "agriculture",
  "automotive",
  "beauty-personal-care",
  "construction",
  "hvac",
  "plumbing",
  "electrical",
  "landscaping",
  "cleaning",
  "pest-control",
  "education-children",
  "entertainment-recreation",
  "financial-services",
  "healthcare",
  "fitness",
  "manufacturing",
  "media-communication",
  "online-technology",
  "ecommerce",
  "saas-software",
  "pet-services",
  "restaurants-food",
  "bars-taverns",
  "retail",
  "convenience-gas",
  "services",
  "transport-logistics",
  "moving-storage",
  "travel",
  "wholesale-distribution",
  "real-estate",
  "laundry-drycleaning",
  "unclassified",
] as const;

export type CanonicalSector = (typeof CANONICAL_SECTORS)[number];

const SECTOR_SET: ReadonlySet<string> = new Set(CANONICAL_SECTORS);

export function isCanonicalSector(s: string): s is CanonicalSector {
  return SECTOR_SET.has(s);
}

/**
 * Keyword rules, evaluated in order against a lower-cased raw category path.
 * More specific trades (hvac, plumbing…) come before their parent buckets so
 * "Construction > Heating & Air Conditioning" maps to hvac, not construction.
 */
const KEYWORD_RULES: readonly [RegExp, CanonicalSector][] = [
  [/hvac|heating.{0,4}(and|&)?.{0,4}air|air.{0,3}conditioning/, "hvac"],
  [/plumb/, "plumbing"],
  [/electric(al)?\b/, "electrical"],
  [/landscap|lawn|tree service/, "landscaping"],
  [/cleaning|janitorial|maid/, "cleaning"],
  [/pest/, "pest-control"],
  [/laundr|dry.?clean/, "laundry-drycleaning"],
  [/moving|storage|delivery/, "moving-storage"],
  [/truck|freight|logistics|transport/, "transport-logistics"],
  [/bar(s)?\s*(&|and)?\s*tavern|night ?club|pub\b/, "bars-taverns"],
  [/restaurant|food service|pizza|cafe|coffee|bakery|food (&|and) beverage/, "restaurants-food"],
  [/convenience|gas station|petrol/, "convenience-gas"],
  [/e-?commerce|online store|amazon|fba/, "ecommerce"],
  [/saas|software/, "saas-software"],
  [/internet|online (&|and)? ?tech|website|digital|technology/, "online-technology"],
  [/health|medical|dental|clinic|pharmac|home care/, "healthcare"],
  [/fitness|gym|yoga/, "fitness"],
  [/beauty|salon|spa|barber|personal care/, "beauty-personal-care"],
  [/pet\b|veterinar|grooming/, "pet-services"],
  [/manufactur|fabricat|machin(e|ing) shop/, "manufacturing"],
  [/wholesale|distribut/, "wholesale-distribution"],
  [/construction|building|contractor|roofing|remodel/, "construction"],
  [/agricultur|farm|ranch/, "agriculture"],
  [/auto(motive)?|car wash|boat|marine|vehicle|repair shop/, "automotive"],
  [/education|school|tutor|child ?care|children|daycare/, "education-children"],
  [/entertainment|leisure|recreation|amusement|event/, "entertainment-recreation"],
  // Whole words only: "owner financing" in a retail listing's title must not
  // read as a financial-services business.
  [/\bfinanc(e|ial)\b|\binsurance\b|\baccounting\b|\bbookkeeping\b|\btax (practice|preparation|service)/, "financial-services"],
  [/media|communication|advertising|marketing agency|publishing/, "media-communication"],
  [/travel|tour/, "travel"],
  [/real estate|property management/, "real-estate"],
  [/retail|store(s)?\b|shop\b/, "retail"],
  [/furniture|home (&|and) office/, "retail"],
  [/service/, "services"],
  [/non-?classifiable/, "unclassified"],
];

/**
 * Buckets that mean "nothing more specific matched" rather than naming a
 * trade.
 *
 * "Building & Construction Service" matches both /construction/ and
 * /service/. If both were returned, a construction company would satisfy a
 * buy box that targets professional services, because the sector rule passes
 * on any overlap. A catch-all that competes with the specific bucket it was
 * meant to back up is not a catch-all, so these apply only when nothing else
 * matched.
 *
 * "online-technology" and "media-communication" are on the list for the same
 * reason: they hold everything from a web shop to a radio station. A listing
 * in one of them has to earn a thesis match on what it says it does (the buy
 * box keywords), not on the bucket.
 */
export const FALLBACK_SECTORS: ReadonlySet<CanonicalSector> = new Set([
  "services", "unclassified", "online-technology", "media-communication",
]);

/**
 * Map a raw category path ("Food & Beverage > Bars & Taverns") to canonical
 * sectors. Returns every matching sector (a path may legitimately live in two
 * buckets); an unrecognisable path returns [] — unknown, never a silent
 * bucket.
 */
export function mapRawSector(rawPath: string | undefined | null): CanonicalSector[] {
  if (!rawPath) return [];
  const lower = rawPath.toLowerCase();
  const out: CanonicalSector[] = [];
  const fallbacks: CanonicalSector[] = [];
  for (const [re, sector] of KEYWORD_RULES) {
    if (!re.test(lower)) continue;
    const bucket = FALLBACK_SECTORS.has(sector) ? fallbacks : out;
    if (!bucket.includes(sector)) bucket.push(sector);
  }
  // A named trade always wins over the generic bucket. Only when nothing
  // specific matched does the fallback stand in for it.
  return out.length > 0 ? out : fallbacks;
}

/** Human name for a canonical sector, for plain-English score reasons. */
export function sectorLabel(sector: string): string {
  const special: Record<string, string> = {
    hvac: "HVAC",
    "saas-software": "SaaS / software",
    ecommerce: "e-commerce",
    "restaurants-food": "Restaurants & food",
    "bars-taverns": "Bars & taverns",
    "convenience-gas": "Convenience & gas",
    "beauty-personal-care": "Beauty & personal care",
    "transport-logistics": "Transport & logistics",
    "moving-storage": "Moving & storage",
    "laundry-drycleaning": "Laundry & dry cleaning",
  };
  return (
    special[sector] ??
    sector
      .split("-")
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ")
  );
}
