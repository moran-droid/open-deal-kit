/**
 * scoring/types.ts — scoring configuration and outcomes.
 *
 * The load-bearing invariant: every rule evaluation has THREE outcomes —
 * pass, fail, or UNKNOWN. A listing that hides its revenue is unknown on the
 * revenue rule, never zero. `?? 0` on a financial figure anywhere in scoring
 * is a defect: it turns every data-poor listing into a bad-looking business
 * instead of an unknown one.
 */

import { z } from "zod";
import type { BuyerCriteria, CanonicalListing, CanonicalMetric } from "../types.js";

// ------------------------------------------------------------------ outcomes

export type RuleOutcome =
  | { verdict: "pass"; reason: string }
  | { verdict: "fail"; reason: string }
  | { verdict: "unknown"; reason: string; missingInput: string }
  /** Rule not applicable to these criteria (e.g. buyer set no keywords). */
  | { verdict: "skip" };

export type OnMissing = "reject" | "ignore" | "penalize" | "needs_review";

export interface RuleInput {
  listing: CanonicalListing;
  metrics: CanonicalMetric[];
  criteria: BuyerCriteria;
}

export type RuleEvaluator = (input: RuleInput) => RuleOutcome;

// -------------------------------------------------------------------- config

/**
 * Per-rule config. `onMissing` is REQUIRED — a rule with no missing-data
 * policy must fail to load, because "what do we do when the seller won't
 * say?" is the decision that separates this scorer from a COALESCE(x, 0).
 */
export const RuleConfigSchema = z
  .object({
    weight: z.number().positive(),
    onMissing: z.enum(["reject", "ignore", "penalize", "needs_review"]),
  })
  .strict();

export const KnockoutsSchema = z
  .object({
    wrongCountry: z.boolean().default(true),
    /**
     * The buyer's avoid-list of words ("insurance agency", "staffing
     * agency"). As a soft weight, a listing that mentions one only loses a
     * few points and can still qualify; as a knockout it is rejected.
     */
    excludedKeyword: z.boolean().default(true),
    /**
     * A buyer who named states did not mean "these, or any state where the
     * numbers happen to work". As a soft weight only, a listing in the wrong
     * state loses those points and can still land exactly on the qualify bar
     * — with a reason on record saying the state is wrong.
     *
     * Safe as a knockout because state_match returns `unknown`, not `fail`,
     * when a listing's state cannot be determined, and knockouts fire only on
     * fail — an unplaceable listing still goes to review. A buy box that
     * names no states (a nationwide buyer) skips the rule entirely.
     */
    wrongState: z.boolean().default(true),
    excludedSector: z.boolean().default(true),
    overMaxPrice: z.boolean().default(true),
    /**
     * A buyer who named target industries did not mean "these, or anything
     * else that happens to fit on price". Without this, sector is only a soft
     * weight and a shortlist fills up with unrelated businesses that qualify
     * on price, state and SDE alone.
     *
     * Safe as a knockout because sector_match returns `unknown`, not `fail`,
     * for a listing whose industry cannot be classified. A buy box that names
     * no sectors skips the rule entirely.
     */
    wrongSector: z.boolean().default(true),
    /**
     * A buyer whose thesis is narrower than any industry bucket ("marketing
     * agencies that serve local businesses" is not a sector). When on, a
     * listing that mentions none of the buy box keywords anywhere is
     * rejected. Off by default; `offThesis` below is the stricter, smarter
     * version and is on.
     */
    wrongKeyword: z.boolean().default(false),
    /**
     * ON by default. A buyer who names an industry or a set of keywords is
     * describing what they will buy, and a business matching none of it is
     * not a near-miss worth a lower score — it is the wrong business.
     */
    offThesis: z.boolean().default(true),
  })
  .strict();

export const ThresholdsSchema = z
  .object({
    /** Score at or above which a listing is 'qualified'. */
    qualifyScore: z.number().min(0).max(100).default(70),
    /** More than this fraction of active rule weight unknown ⇒ needs_review. */
    maxUnknownWeightRatio: z.number().min(0).max(1).default(0.5),
    /** Fewer than this many rules with a known outcome ⇒ needs_review. */
    minKnownRules: z.number().int().nonnegative().default(2),
  })
  .strict();

export const ScoringConfigSchema = z
  .object({
    rules: z.record(z.string(), RuleConfigSchema),
    knockouts: KnockoutsSchema.default({
      wrongCountry: true,
      wrongState: true,
      excludedSector: true,
      excludedKeyword: true,
      overMaxPrice: true,
      wrongSector: true,
      wrongKeyword: false,
      offThesis: true,
    }),
    thresholds: ThresholdsSchema.default({
      qualifyScore: 70,
      maxUnknownWeightRatio: 0.5,
      minKnownRules: 2,
    }),
  })
  .strict();

export type ScoringConfig = z.infer<typeof ScoringConfigSchema>;
export type Knockouts = z.infer<typeof KnockoutsSchema>;
export type Thresholds = z.infer<typeof ThresholdsSchema>;

// -------------------------------------------------------------------- result

export type FitStatus = "scored" | "qualified" | "needs_review" | "rejected";

export interface UnknownInput {
  rule: string;
  missingInput: string;
  note: string;
}

export interface ScoreResult {
  /** 0–100, or null when nothing could be scored at all. */
  score: number | null;
  /**
   * 0–1: the share of active rule weight that had data. `score` alone is
   * "percent of what we could check", so a listing disclosing almost nothing
   * can score 100. Always read the two together.
   */
  coverage: number;
  status: FitStatus;
  /** Plain-English reasons, most important first. Never empty. */
  reasons: string[];
  unknowns: UnknownInput[];
}
