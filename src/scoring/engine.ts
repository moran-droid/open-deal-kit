/**
 * scoring/engine.ts — the pure scorer.
 *
 * score(listing, metrics, criteria, config) → { score, coverage, status, reasons, unknowns }
 *
 * Outcome semantics:
 *   - Hard knockouts (wrong country, excluded industry, over max price…)
 *     short-circuit to 'rejected' — only on a definite FAIL, never on unknown.
 *   - Weighted rules score pass vs fail. UNKNOWN is handled per-rule by its
 *     declared onMissing policy; an unknown financial figure is never zero.
 *   - Too much unknown weight ⇒ 'needs_review', never 'rejected'.
 *   - Every result carries plain-English reasons — a score with no
 *     explanation is not usable.
 */

import type { BuyerCriteria, CanonicalListing, CanonicalMetric } from "../types.js";
import { KNOCKOUT_EVALUATORS, RULE_REGISTRY } from "./rules.js";
import {
  ScoringConfigSchema,
  type ScoreResult,
  type ScoringConfig,
  type UnknownInput,
} from "./types.js";

/**
 * Validate raw config JSON. Throws when any rule is unknown to the registry
 * or is missing its onMissing policy — a rule with no missing-data policy
 * must fail to LOAD, not misbehave later.
 */
export function loadScoringConfig(raw: unknown): ScoringConfig {
  const cfg = ScoringConfigSchema.parse(raw);
  for (const ruleId of Object.keys(cfg.rules)) {
    if (!RULE_REGISTRY[ruleId]) {
      throw new Error(
        `Scoring config references unknown rule "${ruleId}". Known: ${Object.keys(RULE_REGISTRY).join(", ")}`,
      );
    }
  }
  if (Object.keys(cfg.rules).length === 0) {
    throw new Error("Scoring config has no rules");
  }
  return cfg;
}

export function score(
  listing: CanonicalListing,
  metrics: CanonicalMetric[],
  criteria: BuyerCriteria,
  config: ScoringConfig,
): ScoreResult {
  const input = { listing, metrics, criteria };
  const reasons: string[] = [];
  const unknowns: UnknownInput[] = [];

  // ---- 1. hard knockouts ----------------------------------------------------
  for (const [flag, evaluator] of Object.entries(KNOCKOUT_EVALUATORS)) {
    if (!config.knockouts[flag as keyof typeof config.knockouts]) continue;
    const out = evaluator(input);
    if (out.verdict === "fail") {
      return {
        // A knockout is a definite fail on data we HAD, so coverage is full.
        coverage: 1,
        score: 0,
        status: "rejected",
        reasons: [out.reason],
        unknowns,
      };
    }
    // unknown on a knockout is NOT a rejection — it flows into review logic.
    if (out.verdict === "unknown") {
      unknowns.push({ rule: `knockout:${flag}`, missingInput: out.missingInput, note: out.reason });
    }
  }

  // ---- 2. weighted rules ------------------------------------------------------
  let passWeight = 0;
  let knownWeight = 0; // pass + fail + penalize denominators
  let unknownWeight = 0;
  let activeWeight = 0;
  let knownRules = 0;
  let reviewFlag = false;
  let rejectFromPolicy: string | null = null;
  const passReasons: string[] = [];
  const failReasons: string[] = [];

  for (const [ruleId, ruleCfg] of Object.entries(config.rules)) {
    const out = RULE_REGISTRY[ruleId](input);
    if (out.verdict === "skip") continue;
    activeWeight += ruleCfg.weight;

    switch (out.verdict) {
      case "pass":
        passWeight += ruleCfg.weight;
        knownWeight += ruleCfg.weight;
        knownRules++;
        passReasons.push(out.reason);
        break;
      case "fail":
        knownWeight += ruleCfg.weight;
        knownRules++;
        failReasons.push(out.reason);
        break;
      case "unknown":
        unknowns.push({ rule: ruleId, missingInput: out.missingInput, note: out.reason });
        switch (ruleCfg.onMissing) {
          case "ignore":
            // Excluded from the denominator entirely: absence of data
            // neither helps nor hurts.
            break;
          case "penalize":
            // Counts in the denominator, contributes nothing to the
            // numerator — missing data costs exactly its weight.
            knownWeight += ruleCfg.weight;
            break;
          case "needs_review":
            unknownWeight += ruleCfg.weight;
            reviewFlag = true;
            break;
          case "reject":
            rejectFromPolicy = `${out.reason} — and your profile requires this figure`;
            break;
        }
        break;
    }
  }

  if (rejectFromPolicy) {
    return { score: 0, coverage: 1, status: "rejected", reasons: [rejectFromPolicy], unknowns };
  }

  const score100 =
    knownWeight > 0 ? Math.round((10000 * passWeight) / knownWeight) / 100 : null;

  /**
   * COVERAGE — how much of the buy box we were actually able to check.
   *
   * score100 is "percent of what we COULD check", which is honest arithmetic
   * and a misleading headline on its own. A listing that publishes nothing
   * but its state can score 100, because the only rules that ran (country,
   * state) both passed.
   *
   * Coverage is the missing half of the number: 1.0 means every active rule
   * had data, 0.2 means we verified almost nothing. Read them together — a
   * 100 at 0.2 coverage is "nothing contradicts you yet", not "great fit".
   */
  const coverage =
    activeWeight > 0 ? Math.round((100 * knownWeight) / activeWeight) / 100 : 0;

  // ---- 3. status ---------------------------------------------------------------
  const unknownRatio = activeWeight > 0 ? unknownWeight / activeWeight : 0;
  let status: ScoreResult["status"];
  if (
    reviewFlag &&
    (unknownRatio > config.thresholds.maxUnknownWeightRatio ||
      knownRules < config.thresholds.minKnownRules ||
      score100 === null)
  ) {
    status = "needs_review";
  } else if (score100 !== null && score100 >= config.thresholds.qualifyScore && !reviewFlag) {
    status = "qualified";
  } else if (reviewFlag && score100 !== null && score100 >= config.thresholds.qualifyScore) {
    // Looks strong but a review-critical figure is missing: a human decides.
    status = "needs_review";
  } else {
    status = "scored";
  }

  // ---- 4. plain-English explanation ---------------------------------------------
  reasons.push(...passReasons, ...failReasons);
  for (const u of unknowns) {
    if (!u.rule.startsWith("knockout:")) reasons.push(u.note);
  }
  if (reasons.length === 0) {
    reasons.push("No configured rule applied to this listing; nothing to judge it on yet.");
  }

  return { score: score100, coverage, status, reasons, unknowns };
}

/** One-line summary for surfaces that show a single sentence. */
export function summarizeReasons(result: ScoreResult): string {
  return result.reasons.slice(0, 4).join("; ") + (result.reasons.length > 4 ? "; …" : "");
}
