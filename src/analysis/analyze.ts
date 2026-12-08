/**
 * analysis/analyze.ts — the friendly entry point: one deal in plain dollars
 * in, one analysis in plain dollars out.
 */

import { z } from "zod";
import {
  computeDscrBand,
  computeFinancialModel,
  dollarsToMinor,
  maxPriceForDscr,
  reconcileAdjustedSde,
  type DscrBand,
} from "./model.js";
import { legsError, runScenarios } from "./scenarios.js";
import { ANALYSIS_DEFAULTS, type DebtLeg, type FinancialModel, type FinancingTerms } from "./types.js";

// --------------------------------------------------------------------- input

export const TermsInputSchema = z
  .object({
    /** Share of the price funded by the bank / SBA loan, e.g. 0.8. */
    sbaPct: z.number().min(0).max(1),
    /** Annual interest rate as a fraction, e.g. 0.11 for 11%. */
    sbaAnnualRate: z.number().min(0).max(1),
    sbaYears: z.number().positive(),
    sellerNotePct: z.number().min(0).max(1),
    sellerAnnualRate: z.number().min(0).max(1),
    sellerYears: z.number().positive(),
    buyerEquityPct: z.number().min(0).max(1),
    /** DSCR at or above this is a GO. */
    goThreshold: z.number().positive(),
    /** Dollars funded at close on top of equity. */
    workingCapital: z.number().nonnegative(),
    /** Dollars for lawyer and accountant. */
    legalFees: z.number().nonnegative(),
  })
  .partial()
  .strict();

export type TermsInput = z.infer<typeof TermsInputSchema>;

export const RISK_KEYS = [
  "owner_license",
  "key_person",
  "owner_dependent",
  "customer_concentration",
  "aggressive_add_backs",
  "contractor_exposure",
  "lease",
] as const;
export type RiskKey = (typeof RISK_KEYS)[number];

const Money = z.number().nullable().optional();

export const DealInputSchema = z
  .object({
    name: z.string().optional(),
    /** ISO 4217, used to print amounts. Default "USD". */
    currency: z.string().length(3).optional(),
    askingPrice: Money,
    /** What you plan to offer. The model uses this when set, else the asking price. */
    offerPrice: Money,
    /** SDE as the seller or broker states it. */
    sde: Money,
    /**
     * Earnings BEFORE add-backs (e.g. net profit). With `addBacks`, the kit
     * computes its own adjusted SDE = baseEarnings + the add-backs a lender
     * would allow, and uses that instead of the stated SDE.
     */
    baseEarnings: Money,
    addBacks: z
      .array(
        z
          .object({
            item: z.string().optional(),
            amount: z.number(),
            verdict: z.enum(["yes", "partial", "no"]),
            reason: z.string().optional(),
          })
          .strict(),
      )
      .optional(),
    revenue: Money,
    terms: TermsInputSchema.optional(),
    scenarios: z
      .array(
        z
          .object({
            name: z.string().min(1),
            price: Money,
            sde: Money,
            terms: TermsInputSchema.optional(),
            decisionOverride: z.enum(["go", "no_go"]).nullable().optional(),
            decisionNote: z.string().nullable().optional(),
          })
          .strict(),
      )
      .optional(),
    // Descriptive fields, used by draftLoi.
    sector: z.string().optional(),
    location: z.string().optional(),
    /** State or jurisdiction whose law governs the offer. */
    state: z.string().optional(),
    seller: z.string().nullable().optional(),
    risks: z.array(z.enum(RISK_KEYS)).optional(),
    notes: z.string().optional(),
  })
  .strict();

export type DealInput = z.infer<typeof DealInputSchema>;

// -------------------------------------------------------------------- output

export interface LegSummary {
  principal: number;
  annualRate: number;
  years: number;
  monthlyPayment: number;
  annualPayment: number;
}

export interface ScenarioSummary {
  name: string;
  price: number | null;
  sde: number | null;
  dscr: number | null;
  cashFlowAfterDebt: number | null;
  cashToClose: number;
  annualDebtService: number;
  multiple: number | null;
  autoDecision: "go" | "no_go" | "unknown";
  effectiveDecision: "go" | "no_go" | "unknown";
  decisionNote: string | null;
}

export interface DealAnalysis {
  name: string;
  currency: string;
  /** The price the model used. null = unknown, never 0. */
  price: number | null;
  priceSource: "offer" | "asking" | null;
  /** The SDE the model used. null = unknown, never 0. */
  sde: number | null;
  sdeSource: "adjusted" | "stated" | null;
  /** Price ÷ SDE. */
  multiple: number | null;
  financing: {
    loan: LegSummary;
    sellerNote: LegSummary;
    buyerEquity: number;
    cashToClose: number;
    annualDebtService: number;
  };
  /** SDE ÷ annual debt service. null when it cannot be computed. */
  dscr: number | null;
  cashFlowAfterDebt: number | null;
  /** "unknown" is not a "no": it means a number is missing. */
  verdict: "go" | "no_go" | "borderline" | "unknown";
  goThreshold: number;
  addBacks: null | {
    baseEarnings: number;
    defensibleTotal: number;
    adjustedSde: number;
    statedSde: number | null;
    disagreesWithStated: boolean;
    band: DscrBand;
  };
  /** Highest price at which DSCR still meets the threshold, on these terms. */
  maxPriceAtThreshold: number | null;
  scenarios: ScenarioSummary[];
  notes: string[];
  terms: FinancingTerms;
  /** The raw model, in integer minor units (cents). */
  model: FinancialModel;
}

// ------------------------------------------------------------------- helpers

const round2 = (x: number | null) => (x === null ? null : Math.round(x * 100) / 100);
const toDollars = (minor: number) => Math.round(minor) / 100;
const toDollarsOrNull = (minor: number | null) => (minor === null ? null : toDollars(minor));

function legSummary(l: DebtLeg): LegSummary {
  return {
    principal: toDollars(l.principalMinor),
    annualRate: l.annualRate,
    years: l.years,
    monthlyPayment: toDollars(l.monthlyPaymentMinor),
    annualPayment: toDollars(l.annualPaymentMinor),
  };
}

/** Friendly terms (dollars) → model terms (minor units), on top of a base. */
export function toTerms(input: TermsInput | undefined, base: FinancingTerms = ANALYSIS_DEFAULTS): FinancingTerms {
  const { workingCapital, legalFees, ...rest } = input ?? {};
  return {
    ...base,
    ...rest,
    ...(workingCapital !== undefined ? { workingCapitalMinor: Math.round(workingCapital * 100) } : {}),
    ...(legalFees !== undefined ? { legalFeesMinor: Math.round(legalFees * 100) } : {}),
  };
}

/** A blank amount is unknown. So is 0: nobody sells a business for nothing. */
function known(v: number | null | undefined, label: string, notes: string[]): number | null {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  if (v === 0) {
    notes.push(`${label} was 0 and is treated as unknown, not as zero.`);
    return null;
  }
  return v;
}

// ---------------------------------------------------------------------- main

/**
 * Analyse one deal: debt coverage, cash to close, the add-back band, the
 * highest price the earnings support, and any scenarios you asked for.
 */
export function analyzeDeal(raw: unknown): DealAnalysis {
  const deal = DealInputSchema.parse(raw);
  const notes: string[] = [];
  const terms = toTerms(deal.terms);
  const err = legsError(terms);
  if (err) throw new Error(err);

  const offer = known(deal.offerPrice, "offerPrice", notes);
  const asking = known(deal.askingPrice, "askingPrice", notes);
  const price = offer ?? asking;
  const priceSource = offer !== null ? "offer" : asking !== null ? "asking" : null;

  const stated = known(deal.sde, "sde", notes);
  const baseEarnings =
    deal.baseEarnings === null || deal.baseEarnings === undefined || !Number.isFinite(deal.baseEarnings)
      ? null
      : deal.baseEarnings; // may legitimately be 0 or negative
  const addBackList = deal.addBacks ?? [];

  let sde: number | null = stated;
  let sdeSource: DealAnalysis["sdeSource"] = stated !== null ? "stated" : null;
  let addBacks: DealAnalysis["addBacks"] = null;

  const priceMinor = dollarsToMinor(price);

  if (baseEarnings !== null && addBackList.length > 0) {
    const rec = reconcileAdjustedSde(baseEarnings, addBackList, stated);
    const band = computeDscrBand(priceMinor, dollarsToMinor(baseEarnings), addBackList, terms);
    addBacks = {
      baseEarnings,
      defensibleTotal: rec.defensibleTotal,
      adjustedSde: rec.adjustedSde!,
      statedSde: stated,
      disagreesWithStated: rec.disagreesWithClaim,
      band: {
        ...band,
        conservative: round2(band.conservative),
        base: round2(band.base),
        optimistic: round2(band.optimistic),
      },
    };
    sde = rec.adjustedSde;
    sdeSource = "adjusted";
    notes.push(
      "SDE used = base earnings + the add-backs a lender would allow (yes in full, partial at half, no not at all).",
    );
    if (rec.disagreesWithClaim) {
      notes.push("The stated SDE differs from the adjusted SDE by more than 1%. Ask how the stated figure was built.");
    }
    if (band.sensitiveToAddBacks) {
      notes.push("The verdict depends on how the 'partial' add-backs are judged. This one needs a person's call.");
    }
  } else if (addBackList.length > 0) {
    notes.push("Add-backs were given without baseEarnings, so they were not applied. The stated SDE was used as is.");
  }

  const model = computeFinancialModel(priceMinor, dollarsToMinor(sde), terms);

  if (price === null) notes.push("Price is unknown, so the loan could not be sized and DSCR was not computed.");
  if (sde === null) notes.push("SDE is unknown, so DSCR was not computed. Unknown is not a 'no': get the number before deciding.");
  if (sde !== null && sde < 0) notes.push("SDE is negative: the business does not cover its own costs before any debt.");

  const verdict: DealAnalysis["verdict"] =
    addBacks?.band.verdict === "borderline" ? "borderline" : model.verdict ?? "unknown";

  const scenarios = runScenarios(
    (deal.scenarios ?? []).map((s) => ({
      name: s.name,
      priceMinor: dollarsToMinor(s.price === undefined ? price : known(s.price, `scenario "${s.name}" price`, notes)),
      sdeMinor: dollarsToMinor(s.sde === undefined ? sde : known(s.sde, `scenario "${s.name}" sde`, notes)),
      terms: toTerms(s.terms, terms),
      decisionOverride: s.decisionOverride,
      decisionNote: s.decisionNote,
    })),
  ).map(
    (r): ScenarioSummary => ({
      name: r.name,
      price: toDollarsOrNull(r.priceMinor),
      sde: toDollarsOrNull(r.sdeMinor),
      dscr: round2(r.dscr),
      cashFlowAfterDebt: toDollarsOrNull(r.cashFlowMinor),
      cashToClose: toDollars(r.cashToCloseMinor),
      annualDebtService: toDollars(r.annualDebtServiceMinor),
      multiple: round2(r.multiple),
      autoDecision: r.autoDecision ?? "unknown",
      effectiveDecision: r.effectiveDecision ?? "unknown",
      decisionNote: r.decisionNote,
    }),
  );

  const maxMinor = maxPriceForDscr(dollarsToMinor(sde), terms);

  return {
    name: deal.name ?? "Untitled deal",
    currency: (deal.currency ?? "USD").toUpperCase(),
    price,
    priceSource,
    sde,
    sdeSource,
    multiple: round2(model.multiple),
    financing: {
      loan: legSummary(model.sba),
      sellerNote: legSummary(model.sellerNote),
      buyerEquity: toDollars(model.buyerEquityMinor),
      cashToClose: toDollars(model.cashToCloseMinor),
      annualDebtService: toDollars(model.annualDebtServiceMinor),
    },
    dscr: round2(model.dscr),
    cashFlowAfterDebt: toDollarsOrNull(model.postDebtCashFlowMinor),
    verdict,
    goThreshold: terms.goThreshold,
    addBacks,
    // Rounded down to whole thousands: this is a guide, not a bid.
    maxPriceAtThreshold: maxMinor === null ? null : Math.floor(maxMinor / 100_000) * 1000,
    scenarios,
    notes,
    terms,
    model,
  };
}
