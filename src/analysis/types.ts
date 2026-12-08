/**
 * analysis/types.ts — financing terms and the model's output.
 *
 * Money inside the model is integer minor units (cents). The friendly
 * `analyzeDeal` wrapper takes and returns plain dollars.
 */

/**
 * Default financing assumptions: an SBA-style 80 / 10 / 10 structure.
 * These are assumptions, not quotes from a lender — change them per deal.
 */
export const ANALYSIS_DEFAULTS = {
  /** Share of the price funded by the bank / SBA loan. */
  sbaPct: 0.8,
  sbaAnnualRate: 0.11,
  sbaYears: 10,
  /** Share of the price the seller finances. */
  sellerNotePct: 0.1,
  sellerAnnualRate: 0.05,
  sellerYears: 2,
  /** Share of the price the buyer pays in cash. */
  buyerEquityPct: 0.1,
  /**
   * DSCR at or above this is a GO; below it is a NO GO. One number on
   * purpose: a verdict line and a separate "healthy" line that differ let a
   * deal read GO and red at the same time. 1.5 is deliberately conservative;
   * many lenders quote a lower minimum. A person can always override.
   */
  goThreshold: 1.5,
  /** Funded at close, not out of the loan. Zero unless you set it. */
  workingCapitalMinor: 0,
  /** Lawyer and accountant. Same. */
  legalFeesMinor: 0,
} as const;

/**
 * Terms as NUMBERS, not the literal types `as const` produces — otherwise
 * `sbaPct` is typed as exactly 0.8 and the "terms" parameter only looks
 * configurable.
 */
export type FinancingTerms = { -readonly [K in keyof typeof ANALYSIS_DEFAULTS]: number };

export interface DebtLeg {
  principalMinor: number;
  annualRate: number;
  years: number;
  monthlyPaymentMinor: number;
  annualPaymentMinor: number;
}

export interface FinancialModel {
  /** null when the price is unknown — never 0. */
  purchasePriceMinor: number | null;
  /** null when SDE is unknown — never 0. */
  sdeMinor: number | null;
  sba: DebtLeg;
  sellerNote: DebtLeg;
  buyerEquityMinor: number;
  /** Equity + working capital + legal/accounting — what must be in the bank. */
  cashToCloseMinor: number;
  annualDebtServiceMinor: number;
  /** SDE ÷ annual debt service. null when SDE or price is unknown. */
  dscr: number | null;
  postDebtCashFlowMinor: number | null;
  /** null when DSCR could not be computed — NOT a "no". */
  verdict: "go" | "no_go" | null;
  /** Price ÷ SDE. */
  multiple: number | null;
}

export type AddBackVerdict = "yes" | "partial" | "no";

export interface AddBack {
  item?: string;
  amount: number;
  /** Would a lender allow it back? yes = in full, partial = half, no = not at all. */
  verdict: AddBackVerdict;
  reason?: string;
}
