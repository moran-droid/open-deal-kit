/**
 * input.ts — the friendly JSON shapes people (and agents) actually write,
 * and their conversion to the canonical types the scorer reads.
 *
 * Amounts are plain major units ("dollars"): 1200000, "$1.2M", "on request",
 * or null. The conversion is where "unknown is not zero" is protected:
 *
 *   - a field that is absent            → the listing does not report it
 *   - null, "", "N/A", "not disclosed"  → not disclosed
 *   - "on request", "contact broker"    → on request
 *   - 0                                 → not disclosed (a blank field, not a free business)
 *   - a number with no currency         → a warning, and unknown — never USD by default
 */

import { z } from "zod";
import { parseMoneyText } from "./money.js";
import { CANONICAL_SECTORS, isCanonicalSector, mapRawSector } from "./taxonomy.js";
import {
  BuyerCriteriaSchema,
  type BuyerCriteria,
  type CanonicalListing,
  type CanonicalMetric,
  type MetricKind,
} from "./types.js";

// ------------------------------------------------------------------- listing

const MoneyInputSchema = z.union([z.number(), z.string(), z.null()]);
export type MoneyInput = z.infer<typeof MoneyInputSchema>;

export const ListingInputSchema = z
  .object({
    title: z.string(),
    description: z.string().nullable().optional(),
    /** The listing's own category wording, e.g. "Building & Construction > HVAC". */
    category: z.string().nullable().optional(),
    /** Optional: canonical sector slugs, if you already know them. Wins over `category`. */
    sectors: z.array(z.string()).optional(),
    /** ISO 3166-1 alpha-2, e.g. "US". */
    country: z.string().nullable().optional(),
    /** "FL" or "US-FL". */
    state: z.string().nullable().optional(),
    city: z.string().nullable().optional(),
    /** ISO 4217, e.g. "USD". Needed to read numeric amounts. */
    currency: z.string().length(3).nullable().optional(),
    askingPrice: MoneyInputSchema.optional(),
    revenue: MoneyInputSchema.optional(),
    /** Seller's discretionary earnings (often labelled "cash flow"). */
    sde: MoneyInputSchema.optional(),
    ebitda: MoneyInputSchema.optional(),
    // Carried along for your own bookkeeping; the scorer does not read these.
    id: z.union([z.string(), z.number()]).optional(),
    url: z.string().optional(),
    source: z.string().nullable().optional(),
    firstSeen: z.string().nullable().optional(),
    notes: z.string().optional(),
  })
  .strict();

export type ListingInput = z.infer<typeof ListingInputSchema>;

function toMetric(
  metric: MetricKind,
  label: string,
  value: MoneyInput | undefined,
  currency: string | null,
  warnings: string[],
): CanonicalMetric | null {
  if (value === undefined) return null; // absent: the listing does not report it
  const base: CanonicalMetric = {
    metric,
    basis: metric === "asking_price" ? "unknown" : "annual",
    disclosure: "not_disclosed",
    amountMinor: null,
    rangeLowMinor: null,
    rangeHighMinor: null,
    currency: null,
    sourceLabelRaw: label,
    periodEnd: null,
  };
  if (value === null) return base;

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      warnings.push(`${label}: not a finite number, treated as not disclosed`);
      return base;
    }
    if (value === 0) {
      // 0 almost always means "field left blank", not a free business.
      warnings.push(`${label}: 0 treated as not disclosed, not as zero`);
      return base;
    }
    if (!currency) {
      warnings.push(`${label}: a number with no currency cannot be compared; set "currency" on the listing`);
      return base;
    }
    // Negative earnings are real (a loss-making year) and are kept.
    return { ...base, disclosure: "disclosed", amountMinor: String(Math.round(value * 100)), currency };
  }

  const parsed = parseMoneyText(value, { currencyHint: currency ?? undefined });
  switch (parsed.kind) {
    case "amount":
      return { ...base, disclosure: "disclosed", amountMinor: parsed.amountMinor.toString(), currency: parsed.currency };
    case "range":
      return {
        ...base,
        disclosure: "range",
        rangeLowMinor: parsed.lowMinor.toString(),
        rangeHighMinor: parsed.highMinor.toString(),
        currency: parsed.currency,
      };
    case "on_request":
      return { ...base, disclosure: "on_request" };
    case "not_disclosed":
      return base;
    case "unparseable":
      // A disclosed-but-unreadable amount must not silently become a number.
      warnings.push(`${label}: ${parsed.reason}`);
      return base;
  }
}

/** Friendly listing JSON → the canonical listing the rules read. */
export function toCanonicalListing(raw: unknown): CanonicalListing {
  const l = ListingInputSchema.parse(raw);
  const warnings: string[] = [];
  const currency = l.currency ? l.currency.toUpperCase() : null;

  let sectors: string[];
  if (l.sectors && l.sectors.length > 0) {
    sectors = normaliseSectors(l.sectors, "listing.sectors");
  } else {
    // From the listing's own category only. The title is NOT used: words in
    // a title ("Fire Prevention", "Carpet") would be misread as industries,
    // and a wrong industry can reject a listing. No category → unknown.
    sectors = mapRawSector(l.category);
  }

  const country = l.country ? l.country.trim().toUpperCase() : null;
  const stateCode = l.state ? l.state.trim().toUpperCase().replace(/^[A-Z]{2}-/, "") : null;

  const metrics = [
    toMetric("asking_price", "askingPrice", l.askingPrice, currency, warnings),
    toMetric("gross_revenue", "revenue", l.revenue, currency, warnings),
    toMetric("sde", "sde", l.sde, currency, warnings),
    toMetric("ebitda", "ebitda", l.ebitda, currency, warnings),
  ].filter((m): m is CanonicalMetric => m !== null);

  return {
    title: l.title,
    descriptionText: l.description ?? null,
    sectorRawPath: l.category ?? null,
    sectors,
    countryIso2: country,
    // "XX" is the ISO user-assigned code for "unknown country".
    subdivisionIso: stateCode ? `${country ?? "XX"}-${stateCode}` : null,
    city: l.city ?? null,
    parseWarnings: warnings,
    metrics,
  };
}

/** True when the value already looks like a CanonicalListing. */
export function isCanonicalListing(v: unknown): v is CanonicalListing {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return Array.isArray(o.metrics) && Array.isArray(o.sectors) && "countryIso2" in o;
}

// ------------------------------------------------------------------- buy box

const RangeSchema = z
  .object({ min: z.number().nonnegative().optional(), max: z.number().positive().optional() })
  .strict();

export const BuyBoxInputSchema = z
  .object({
    label: z.string().optional(),
    /** ISO 3166-1 alpha-2 codes, e.g. ["US"]. */
    countries: z.array(z.string()).min(1),
    /** State codes, e.g. ["FL", "GA"]. Leave out for nationwide. */
    states: z.array(z.string()).optional(),
    /** Canonical sector slugs — see CANONICAL_SECTORS. */
    sectors: z.array(z.string()).optional(),
    excludedSectors: z.array(z.string()).optional(),
    /** Words that say what you want to buy ("hvac", "plumbing"). */
    keywords: z.array(z.string()).optional(),
    /** Words that rule a listing out ("franchise resale"). */
    excludedKeywords: z.array(z.string()).optional(),
    /** ISO 4217 currency of every range below. */
    currency: z.string().length(3),
    /** Asking price range, in major units (dollars). */
    price: RangeSchema.optional(),
    revenue: RangeSchema.optional(),
    sde: RangeSchema.optional(),
  })
  .strict();

export type BuyBoxInput = z.infer<typeof BuyBoxInputSchema>;

function normaliseSectors(list: string[], field: string): string[] {
  return list.map((s) => {
    const slug = s.trim().toLowerCase().replace(/[\s_]+/g, "-");
    if (!isCanonicalSector(slug)) {
      throw new Error(
        `${field}: "${s}" is not a known sector. Use one of: ${CANONICAL_SECTORS.join(", ")}. ` +
          `For a narrower thesis, put the words in "keywords" instead.`,
      );
    }
    return slug;
  });
}

const minor = (dollars: number | undefined) =>
  dollars === undefined ? undefined : Math.round(dollars * 100);

/**
 * Friendly buy box JSON (dollars) → BuyerCriteria (minor units).
 * A value that already is a BuyerCriteria (it has `...Minor` keys) is
 * validated and passed through.
 */
export function toCriteria(raw: unknown): BuyerCriteria {
  if (raw && typeof raw === "object" && Object.keys(raw).some((k) => k.endsWith("Minor"))) {
    const c = BuyerCriteriaSchema.parse(raw);
    return {
      ...c,
      sectors: c.sectors && normaliseSectors(c.sectors, "sectors"),
      excludedSectors: c.excludedSectors && normaliseSectors(c.excludedSectors, "excludedSectors"),
    };
  }
  const b = BuyBoxInputSchema.parse(raw);
  // An unknown sector slug would never match anything, and with the sector
  // knockout on it would quietly reject every listing. Fail loudly instead.
  const criteria = {
    label: b.label,
    countries: b.countries.map((c) => c.trim().toUpperCase()),
    states: b.states?.map((s) => s.trim().toUpperCase().replace(/^[A-Z]{2}-/, "")),
    sectors: b.sectors && normaliseSectors(b.sectors, "sectors"),
    excludedSectors: b.excludedSectors && normaliseSectors(b.excludedSectors, "excludedSectors"),
    keywords: b.keywords,
    excludedKeywords: b.excludedKeywords,
    currency: b.currency.toUpperCase(),
    priceMinMinor: minor(b.price?.min),
    priceMaxMinor: minor(b.price?.max),
    revenueMinMinor: minor(b.revenue?.min),
    revenueMaxMinor: minor(b.revenue?.max),
    sdeMinMinor: minor(b.sde?.min),
    sdeMaxMinor: minor(b.sde?.max),
  };
  // Drop undefined keys so the strict schema sees only what was given.
  return BuyerCriteriaSchema.parse(JSON.parse(JSON.stringify(criteria)));
}
