/**
 * types.ts — the canonical shapes the scorer reads.
 *
 * Most callers never build these by hand: `scoreListing` accepts the friendly
 * JSON shapes in `input.ts` (plain dollars, plain strings) and converts them.
 * These are the precise internal form: money in integer minor units (cents),
 * disclosure as a first-class state.
 */

import { z } from "zod";

// ------------------------------------------------------------- buyer criteria

/** A buy box. Money bounds are integer minor units (cents) in `currency`. */
export const BuyerCriteriaSchema = z
  .object({
    label: z.string().optional(),
    /** ISO 3166-1 alpha-2, e.g. ["US"]. */
    countries: z.array(z.string().length(2)).min(1),
    /** Subdivision codes without country prefix, e.g. ["FL", "GA"]. */
    states: z.array(z.string().min(2).max(3)).optional(),
    /** Canonical sector slugs (taxonomy.ts). */
    sectors: z.array(z.string()).optional(),
    excludedSectors: z.array(z.string()).optional(),
    /** Terms the buyer WANTS to see. A mention scores in the listing's favour. */
    keywords: z.array(z.string()).optional(),
    /**
     * Terms the buyer wants to AVOID. A mention counts against the listing —
     * the exact opposite of `keywords`, which is why the two are separate
     * fields rather than one list with a sign convention.
     */
    excludedKeywords: z.array(z.string()).optional(),
    /** Currency every money bound below is denominated in. Required. */
    currency: z.string().length(3),
    priceMinMinor: z.number().int().nonnegative().optional(),
    priceMaxMinor: z.number().int().positive().optional(),
    revenueMinMinor: z.number().int().nonnegative().optional(),
    revenueMaxMinor: z.number().int().positive().optional(),
    sdeMinMinor: z.number().int().nonnegative().optional(),
    sdeMaxMinor: z.number().int().positive().optional(),
  })
  .strict();

export type BuyerCriteria = z.infer<typeof BuyerCriteriaSchema>;

// ----------------------------------------------------------- canonical output

export type MetricKind =
  | "asking_price"
  | "gross_revenue"
  | "sde"
  | "ebitda"
  | "net_profit"
  | "owner_benefit"
  | "cash_flow_unspecified"
  | "inventory_value"
  | "ffe_value"
  | "real_estate_value";

export type MetricBasis = "annual" | "ttm" | "monthly" | "ytd" | "projected" | "unknown";

export type MetricDisclosure =
  | "disclosed"
  | "range"
  | "on_request"
  | "not_disclosed"
  | "behind_auth";

export interface CanonicalMetric {
  metric: MetricKind;
  basis: MetricBasis;
  disclosure: MetricDisclosure;
  /** Integer minor units (cents), only when disclosure === 'disclosed'. */
  amountMinor: string | null; // decimal string — survives JSON, no float ever
  rangeLowMinor: string | null;
  rangeHighMinor: string | null;
  currency: string | null;
  /** The source's own wording ("Cash Flow"), so scoring never reads UI labels. */
  sourceLabelRaw: string | null;
  periodEnd: string | null; // ISO date
}

/** A listing in the form the rules read. */
export interface CanonicalListing {
  title: string;
  descriptionText: string | null;
  /** The source's own category wording, kept for evidence. */
  sectorRawPath: string | null;
  /** Canonical sector slugs derived via taxonomy.ts. */
  sectors: string[];
  countryIso2: string | null;
  /** ISO 3166-2, e.g. "US-FL". */
  subdivisionIso: string | null;
  city: string | null;
  /** Things the input could not be read as (e.g. an amount with no currency). */
  parseWarnings: string[];
  metrics: CanonicalMetric[];
}
