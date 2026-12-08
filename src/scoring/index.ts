import { isCanonicalListing, toCanonicalListing, toCriteria } from "../input.js";
import { loadScoringConfig, score } from "./engine.js";
import type { ScoreResult, ScoringConfig } from "./types.js";

export { score, loadScoringConfig, summarizeReasons } from "./engine.js";
export { RULE_REGISTRY, KNOCKOUT_EVALUATORS, SDE_IMPUTATION_MULTIPLE, thesisKeywordHit } from "./rules.js";
export * from "./types.js";

/**
 * A sensible starting config. Weights favour the money rules — that is what
 * an acquisition screen is — with geography and sector as meaningful but
 * secondary signals. Every rule states what happens when its input is
 * missing; none of them treats missing as zero.
 */
export const DEFAULT_SCORING_CONFIG = {
  rules: {
    sector_match: { weight: 20, onMissing: "needs_review" },
    sector_not_excluded: { weight: 10, onMissing: "needs_review" },
    state_match: { weight: 15, onMissing: "needs_review" },
    price_in_range: { weight: 20, onMissing: "needs_review" },
    revenue_in_range: { weight: 20, onMissing: "needs_review" },
    sde_in_range: { weight: 15, onMissing: "needs_review" },
    price_coherent: { weight: 8, onMissing: "needs_review" },
  },
  knockouts: { wrongCountry: true, wrongState: true, excludedSector: true, excludedKeyword: true, overMaxPrice: true, wrongSector: true },
  thresholds: { qualifyScore: 70, maxUnknownWeightRatio: 0.5, minKnownRules: 2 },
} as const;

export interface ScoreListingResult extends ScoreResult {
  /** Input problems worth knowing about (e.g. an amount with no currency). */
  warnings: string[];
}

/**
 * Score one listing against one buy box.
 *
 * `listing` and `criteria` may be the friendly JSON shapes (see input.ts:
 * plain dollars, "on request", null) or the canonical types. `config` is
 * optional; the default is DEFAULT_SCORING_CONFIG.
 */
export function scoreListing(
  listing: unknown,
  criteria: unknown,
  config?: unknown,
): ScoreListingResult {
  const l = isCanonicalListing(listing) ? listing : toCanonicalListing(listing);
  const c = toCriteria(criteria);
  const cfg: ScoringConfig = loadScoringConfig(config ?? DEFAULT_SCORING_CONFIG);
  const result = score(l, l.metrics, c, cfg);
  return { ...result, warnings: l.parseWarnings ?? [] };
}
