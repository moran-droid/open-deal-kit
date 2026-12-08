import {
  ANALYSIS_DEFAULTS,
  type AddBack,
  type DebtLeg,
  type FinancialModel,
  type FinancingTerms,
} from "./types.js";

/**
 * The financial model. Deterministic arithmetic, not an AI call: an agent or
 * a person reads the documents and judges the add-backs; the maths is done
 * here, so it is reproducible, auditable and testable.
 */

/** Standard amortising payment, in integer minor units. */
export function monthlyPaymentMinor(
  principalMinor: number,
  annualRate: number,
  years: number,
): number {
  if (principalMinor <= 0 || years <= 0) return 0;
  const n = Math.round(years * 12);
  const r = annualRate / 12;
  // A 0% note amortises linearly; the standard formula divides by zero.
  if (r === 0) return Math.round(principalMinor / n);
  const factor = r / (1 - Math.pow(1 + r, -n));
  return Math.round(principalMinor * factor);
}

function leg(principalMinor: number, annualRate: number, years: number): DebtLeg {
  const monthly = monthlyPaymentMinor(principalMinor, annualRate, years);
  return {
    principalMinor,
    annualRate,
    years,
    monthlyPaymentMinor: monthly,
    annualPaymentMinor: monthly * 12,
  };
}

/**
 * Build the model from a purchase price and an SDE, both in minor units.
 *
 * Returns `dscr: null` and `verdict: null` when an input is missing. That is
 * deliberate and matches the scorer's three-valued logic: an unknown DSCR is
 * not a failing DSCR, and must never render as "no go". The missing input
 * itself stays null too — it is never echoed back as 0.
 */
export function computeFinancialModel(
  purchasePriceMinor: number | null,
  sdeMinor: number | null,
  terms: FinancingTerms = ANALYSIS_DEFAULTS,
): FinancialModel {
  const price = purchasePriceMinor ?? 0; // only to size the (empty) legs

  const sba = leg(Math.round(price * terms.sbaPct), terms.sbaAnnualRate, terms.sbaYears);
  const sellerNote = leg(
    Math.round(price * terms.sellerNotePct),
    terms.sellerAnnualRate,
    terms.sellerYears,
  );
  const buyerEquityMinor = Math.round(price * terms.buyerEquityPct);
  const annualDebtServiceMinor = sba.annualPaymentMinor + sellerNote.annualPaymentMinor;

  const canScore =
    purchasePriceMinor !== null &&
    purchasePriceMinor > 0 &&
    sdeMinor !== null &&
    annualDebtServiceMinor > 0;

  const dscr = canScore ? sdeMinor! / annualDebtServiceMinor : null;

  /*
   * Cash to close is NOT just the equity cheque.
   *
   * A buyer also funds working capital on day one and pays their lawyer and
   * accountant. Reporting equity alone understates what someone actually
   * needs in the bank, which is the number that decides whether they can
   * close at all.
   */
  const cashToCloseMinor =
    buyerEquityMinor + (terms.workingCapitalMinor ?? 0) + (terms.legalFeesMinor ?? 0);

  return {
    purchasePriceMinor,
    sdeMinor,
    sba,
    sellerNote,
    buyerEquityMinor,
    cashToCloseMinor,
    annualDebtServiceMinor,
    dscr,
    postDebtCashFlowMinor: canScore ? sdeMinor! - annualDebtServiceMinor : null,
    verdict: dscr === null ? null : dscr >= terms.goThreshold ? "go" : "no_go",
    multiple:
      purchasePriceMinor && sdeMinor && sdeMinor > 0
        ? purchasePriceMinor / sdeMinor
        : null,
  };
}

/**
 * Loan sizing: the highest price at which DSCR still meets `targetDscr`,
 * given the SDE and the financing structure.
 *
 * Debt service is linear in price (each leg is a fixed share of it), so this
 * is a closed form, not a search. Returns null when SDE is unknown or not
 * positive, or when the structure carries no debt.
 */
export function maxPriceForDscr(
  sdeMinor: number | null,
  terms: FinancingTerms = ANALYSIS_DEFAULTS,
  targetDscr: number = terms.goThreshold,
): number | null {
  if (sdeMinor === null || sdeMinor <= 0 || targetDscr <= 0) return null;
  // Annual debt service per unit of price, measured on a large notional price
  // so payment rounding does not matter.
  const NOTIONAL = 1_000_000_000_00;
  const perUnit = computeFinancialModel(NOTIONAL, sdeMinor, terms).annualDebtServiceMinor / NOTIONAL;
  if (perUnit <= 0) return null;
  return Math.floor(sdeMinor / (targetDscr * perUnit));
}

/**
 * The defensible add-backs: only what a lender would allow. 'partial' counts
 * at half — a convention for "some of this is real but not all of it".
 */
export function defensibleAddBacksTotal(
  addBacks: Pick<AddBack, "amount" | "verdict">[],
): number {
  return addBacks.reduce((sum, a) => {
    if (!Number.isFinite(a.amount) || a.amount <= 0) return sum;
    if (a.verdict === "yes") return sum + a.amount;
    if (a.verdict === "partial") return sum + a.amount / 2;
    return sum;
  }, 0);
}

/** Whole dollars (as a CIM states them) → integer minor units. */
export function dollarsToMinor(v: number | null | undefined): number | null {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  return Math.round(v * 100);
}

/**
 * The defensible SDE, computed HERE rather than trusted from whoever (or
 * whatever) read the documents.
 *
 * "SDE using only defensible add-backs" is ambiguous enough that a capable
 * reader — human or model — can report a figure that ignores its own add-back
 * verdicts. It is the number the whole DSCR hangs off, so the judgement
 * (which add-backs a lender allows) is the reader's job and the arithmetic is
 * done here. The reader's own figure is kept only to flag disagreement.
 */
export function reconcileAdjustedSde(
  baseEarnings: number | null,
  addBacks: Pick<AddBack, "amount" | "verdict">[],
  claimed: number | null,
): { adjustedSde: number | null; defensibleTotal: number; disagreesWithClaim: boolean } {
  const defensibleTotal = defensibleAddBacksTotal(addBacks);
  if (baseEarnings === null) {
    return { adjustedSde: null, defensibleTotal, disagreesWithClaim: false };
  }
  const adjustedSde = baseEarnings + defensibleTotal;
  // Tolerate rounding, flag anything materially different (>1% or >1,000).
  const drift = claimed === null ? 0 : Math.abs(claimed - adjustedSde);
  const tolerance = Math.max(1000, Math.abs(adjustedSde) * 0.01);
  return {
    adjustedSde,
    defensibleTotal,
    disagreesWithClaim: claimed !== null && drift > tolerance,
  };
}

// ---------------------------------------------------------------- DSCR band

/**
 * WHY THIS EXISTS
 *
 * Add-back verdicts are judgement calls, and two careful reads of the same
 * documents can differ: owner salary "no" on one read and "partial" on the
 * next, a one-off legal bill "partial" then "yes". Differences like that can
 * move DSCR from well under the threshold to well over it — the deal flips
 * from reject to approve on a re-read.
 *
 * The answer is not to pretend one read is authoritative. It is to carry the
 * uncertainty forward: score the conservative and optimistic ends too, and
 * when they straddle the threshold, say "borderline" instead of inventing a
 * decision.
 *
 * A borderline deal is a deal for a person to look at — the same principle
 * as needs_review in the scorer.
 */
export interface DscrBand {
  conservative: number | null;  // only "yes" add-backs
  base: number | null;          // "yes" + half of "partial"
  optimistic: number | null;    // "yes" + all "partial"
  verdict: "go" | "no_go" | "borderline" | null;
  /** True when the band crosses the threshold — the decision is not robust. */
  sensitiveToAddBacks: boolean;
}

export function computeDscrBand(
  purchasePriceMinor: number | null,
  baseEarningsMinor: number | null,
  addBacks: Pick<AddBack, "amount" | "verdict">[],
  terms: FinancingTerms = ANALYSIS_DEFAULTS,
): DscrBand {
  const none: DscrBand = {
    conservative: null, base: null, optimistic: null,
    verdict: null, sensitiveToAddBacks: false,
  };
  if (purchasePriceMinor === null || purchasePriceMinor <= 0 || baseEarningsMinor === null) {
    return none;
  }

  const sum = (f: (a: Pick<AddBack, "amount" | "verdict">) => number) =>
    Math.round(
      addBacks.reduce(
        (t, a) => (Number.isFinite(a.amount) && a.amount > 0 ? t + f(a) : t),
        0,
      ) * 100,
    );

  const yesOnly = sum((a) => (a.verdict === "yes" ? a.amount : 0));
  const halfPartial = sum((a) =>
    a.verdict === "yes" ? a.amount : a.verdict === "partial" ? a.amount / 2 : 0,
  );
  const allPartial = sum((a) =>
    a.verdict === "yes" || a.verdict === "partial" ? a.amount : 0,
  );

  const dscrFor = (addMinor: number) =>
    computeFinancialModel(purchasePriceMinor, baseEarningsMinor + addMinor, terms).dscr;

  const conservative = dscrFor(yesOnly);
  const base = dscrFor(halfPartial);
  const optimistic = dscrFor(allPartial);

  if (conservative === null || base === null || optimistic === null) return none;

  const t = terms.goThreshold;
  const straddles = conservative < t && optimistic >= t;

  return {
    conservative,
    base,
    optimistic,
    // Only call it when the whole band agrees. Otherwise a person decides.
    verdict: straddles ? "borderline" : optimistic < t ? "no_go" : "go",
    sensitiveToAddBacks: straddles,
  };
}
