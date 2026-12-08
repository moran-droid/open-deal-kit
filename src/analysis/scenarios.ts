import { computeFinancialModel } from "./model.js";
import { ANALYSIS_DEFAULTS, type FinancingTerms } from "./types.js";

/**
 * Financing scenarios — several per deal.
 *
 * Modelling an acquisition is comparing structures, not settling on one:
 * more seller note and less equity, a longer bank term, a lower price.
 * Everything here is pure: derived numbers are computed on every call and
 * never stored, so they cannot drift from the inputs that produced them.
 */

export interface ScenarioInput {
  name: string;
  priceMinor: number | null;
  sdeMinor: number | null;
  terms?: Partial<FinancingTerms>;
  /** A person's call that overrides what DSCR says. */
  decisionOverride?: "go" | "no_go" | null;
  decisionNote?: string | null;
}

export interface ScenarioResult {
  name: string;
  priceMinor: number | null;
  sdeMinor: number | null;
  terms: FinancingTerms;
  dscr: number | null;
  cashFlowMinor: number | null;
  cashToCloseMinor: number;
  annualDebtServiceMinor: number;
  multiple: number | null;
  /** What DSCR says. null = could not be computed, which is not a "no". */
  autoDecision: "go" | "no_go" | null;
  /** The override if one is set, otherwise what DSCR says. */
  effectiveDecision: "go" | "no_go" | null;
  decisionNote: string | null;
}

/** Returns an error message when the three legs do not add up to the price. */
export function legsError(terms: FinancingTerms): string | null {
  const sum = terms.sbaPct + terms.sellerNotePct + terms.buyerEquityPct;
  if (Math.abs(sum - 1) > 0.0001) {
    return `The loan, seller note and equity come to ${(sum * 100).toFixed(0)}% of the price, not 100%.`;
  }
  return null;
}

export function runScenario(input: ScenarioInput): ScenarioResult {
  if (!input.name.trim()) throw new Error("Give the scenario a name.");
  const terms: FinancingTerms = { ...ANALYSIS_DEFAULTS, ...input.terms };
  const err = legsError(terms);
  if (err) throw new Error(`Scenario "${input.name}": ${err}`);

  const model = computeFinancialModel(input.priceMinor, input.sdeMinor, terms);
  const override = input.decisionOverride ?? null;
  return {
    name: input.name.trim(),
    priceMinor: input.priceMinor,
    sdeMinor: input.sdeMinor,
    terms,
    dscr: model.dscr,
    cashFlowMinor: model.postDebtCashFlowMinor,
    cashToCloseMinor: model.cashToCloseMinor,
    annualDebtServiceMinor: model.annualDebtServiceMinor,
    multiple: model.multiple,
    autoDecision: model.verdict,
    // A person who knows the seller will take a smaller note is right in a
    // way the arithmetic cannot be.
    effectiveDecision: override ?? model.verdict,
    decisionNote: input.decisionNote ?? null,
  };
}

export function runScenarios(inputs: ScenarioInput[]): ScenarioResult[] {
  const names = new Set<string>();
  for (const i of inputs) {
    const n = i.name.trim().toLowerCase();
    if (names.has(n)) throw new Error(`Two scenarios are both called "${i.name}".`);
    names.add(n);
  }
  return inputs.map(runScenario);
}
