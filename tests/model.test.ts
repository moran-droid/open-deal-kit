import { describe, expect, it } from "vitest";
import {
  computeDscrBand,
  computeFinancialModel,
  defensibleAddBacksTotal,
  dollarsToMinor,
  maxPriceForDscr,
  monthlyPaymentMinor,
  reconcileAdjustedSde,
} from "../src/analysis/model.js";
import { runScenario, runScenarios } from "../src/analysis/scenarios.js";
import { ANALYSIS_DEFAULTS } from "../src/analysis/types.js";

const $ = (dollars: number) => dollars * 100;

describe("amortisation", () => {
  it("matches an independently computed loan payment", () => {
    // 800,000 at 11% over 10 years = 11,020.00 a month.
    expect(monthlyPaymentMinor($(800_000), 0.11, 10) / 100).toBeCloseTo(11020.0, 1);
  });

  it("amortises the balance to zero over the term", () => {
    // Stronger than any single constant: if the payment is wrong by a cent
    // the balance will not land on zero.
    const principal = $(800_000);
    const r = 0.11 / 12;
    const pmt = monthlyPaymentMinor(principal, 0.11, 10);
    let balance = principal;
    for (let i = 0; i < 120; i++) balance = balance + balance * r - pmt;
    expect(Math.abs(balance) / 100).toBeLessThan(1);
  });

  it("amortises a 0% seller note linearly instead of dividing by zero", () => {
    expect(monthlyPaymentMinor($(24_000), 0, 2)).toBe($(1_000));
  });

  it("returns 0 for a leg that does not exist", () => {
    expect(monthlyPaymentMinor(0, 0.11, 10)).toBe(0);
  });
});

describe("computeFinancialModel", () => {
  it("splits the price 80/10/10 by default", () => {
    const m = computeFinancialModel($(1_000_000), $(300_000));
    expect(m.sba.principalMinor).toBe($(800_000));
    expect(m.sellerNote.principalMinor).toBe($(100_000));
    expect(m.buyerEquityMinor).toBe($(100_000));
  });

  it("accepts terms other than the defaults", () => {
    const m = computeFinancialModel($(1_000_000), $(300_000), {
      ...ANALYSIS_DEFAULTS,
      sbaPct: 0.7, sellerNotePct: 0.2, buyerEquityPct: 0.1,
    });
    expect(m.sba.principalMinor).toBe($(700_000));
    expect(m.sellerNote.principalMinor).toBe($(200_000));
  });

  it("computes DSCR as SDE over annual debt service", () => {
    const m = computeFinancialModel($(1_000_000), $(300_000));
    expect(m.dscr).toBeCloseTo(m.sdeMinor! / m.annualDebtServiceMinor, 10);
    expect(m.dscr!).toBeGreaterThan(1);
  });

  it("says GO at or above the threshold and NO GO below it", () => {
    const strong = computeFinancialModel($(1_000_000), $(400_000));
    expect(strong.verdict).toBe("go");
    expect(strong.dscr!).toBeGreaterThanOrEqual(ANALYSIS_DEFAULTS.goThreshold);
    expect(strong.postDebtCashFlowMinor!).toBeGreaterThan(0);

    const weak = computeFinancialModel($(2_000_000), $(200_000));
    expect(weak.dscr!).toBeLessThan(1.5);
    expect(weak.verdict).toBe("no_go");
  });

  it("returns null — not 'no go' — when SDE is unknown, and does not echo the gap back as 0", () => {
    const m = computeFinancialModel($(1_000_000), null);
    // An unscoreable deal is an unknown, never a rejection. Rendering this as
    // "no go" would quietly kill every deal whose seller withheld earnings.
    expect(m.dscr).toBeNull();
    expect(m.verdict).toBeNull();
    expect(m.postDebtCashFlowMinor).toBeNull();
    expect(m.multiple).toBeNull();
    expect(m.sdeMinor).toBeNull();
  });

  it("returns null when the price is unknown", () => {
    const m = computeFinancialModel(null, $(300_000));
    expect(m.verdict).toBeNull();
    expect(m.dscr).toBeNull();
    expect(m.purchasePriceMinor).toBeNull();
  });

  it("reports negative cash flow rather than hiding it", () => {
    expect(computeFinancialModel($(3_000_000), $(150_000)).postDebtCashFlowMinor!).toBeLessThan(0);
  });

  it("handles a negative SDE without crashing", () => {
    const m = computeFinancialModel($(500_000), $(-50_000));
    expect(m.dscr!).toBeLessThan(0);
    expect(m.verdict).toBe("no_go");
  });

  it("computes the earnings multiple", () => {
    expect(computeFinancialModel($(1_200_000), $(300_000)).multiple).toBeCloseTo(4, 10);
  });

  it("a longer loan term lowers debt service and lifts DSCR", () => {
    const ten = computeFinancialModel($(1_000_000), $(300_000), { ...ANALYSIS_DEFAULTS, sbaYears: 10 });
    const twentyFive = computeFinancialModel($(1_000_000), $(300_000), { ...ANALYSIS_DEFAULTS, sbaYears: 25 });
    expect(twentyFive.annualDebtServiceMinor).toBeLessThan(ten.annualDebtServiceMinor);
    expect(twentyFive.dscr!).toBeGreaterThan(ten.dscr!);
  });
});

describe("cash to close", () => {
  it("is equity alone when nothing else is funded", () => {
    const m = computeFinancialModel($(1_000_000), $(300_000));
    expect(m.cashToCloseMinor).toBe(m.buyerEquityMinor);
  });

  it("adds working capital and professional fees — the money nobody remembers", () => {
    const m = computeFinancialModel($(1_000_000), $(300_000), {
      ...ANALYSIS_DEFAULTS,
      workingCapitalMinor: $(50_000),
      legalFeesMinor: $(15_000),
    });
    expect(m.cashToCloseMinor).toBe($(165_000));
    // And it must not touch the debt maths.
    expect(m.dscr).toBeCloseTo(computeFinancialModel($(1_000_000), $(300_000)).dscr!, 6);
  });
});

describe("maxPriceForDscr — loan sizing", () => {
  it("finds the price at which DSCR sits on the threshold", () => {
    const max = maxPriceForDscr($(300_000))!;
    expect(computeFinancialModel(max, $(300_000)).dscr!).toBeCloseTo(1.5, 3);
    expect(computeFinancialModel(max + $(10_000), $(300_000)).verdict).toBe("no_go");
    expect(computeFinancialModel(max - $(10_000), $(300_000)).verdict).toBe("go");
  });
  it("takes a different target", () => {
    const max = maxPriceForDscr($(300_000), ANALYSIS_DEFAULTS, 1.25)!;
    expect(computeFinancialModel(max, $(300_000)).dscr!).toBeCloseTo(1.25, 3);
  });
  it("is unknown when SDE is unknown or not positive", () => {
    expect(maxPriceForDscr(null)).toBeNull();
    expect(maxPriceForDscr($(-10_000))).toBeNull();
  });
});

describe("defensibleAddBacksTotal", () => {
  it("takes 'yes' in full, 'partial' at half, and 'no' not at all", () => {
    expect(
      defensibleAddBacksTotal([
        { amount: 40_000, verdict: "yes" },
        { amount: 20_000, verdict: "partial" },
        { amount: 90_000, verdict: "no" },
      ]),
    ).toBe(50_000);
  });
  it("ignores junk amounts", () => {
    expect(defensibleAddBacksTotal([{ amount: Number.NaN, verdict: "yes" }, { amount: -5, verdict: "yes" }])).toBe(0);
  });
});

describe("dollarsToMinor", () => {
  it("converts without floating point drift", () => {
    expect(dollarsToMinor(1_234_567.89)).toBe(123_456_789);
    expect(dollarsToMinor(0.1)).toBe(10);
  });
  it("passes absence through as absence", () => {
    expect(dollarsToMinor(null)).toBeNull();
    expect(dollarsToMinor(undefined)).toBeNull();
  });
});

/*
 * An invented add-back schedule, judged twice. The two reads differ on three
 * items — which is what happens when two careful people (or two model runs)
 * read the same documents.
 */
const READ_A = [
  { amount: 150_000, verdict: "no" as const },      // owner salary
  { amount: 30_000, verdict: "yes" as const },
  { amount: 80_000, verdict: "partial" as const },  // one-off legal bill
  { amount: 40_000, verdict: "partial" as const },  // family member on payroll
  { amount: 20_000, verdict: "yes" as const },
  { amount: 60_000, verdict: "no" as const },
];
const READ_B = [
  { amount: 150_000, verdict: "partial" as const },
  { amount: 30_000, verdict: "yes" as const },
  { amount: 80_000, verdict: "yes" as const },
  { amount: 40_000, verdict: "yes" as const },
  { amount: 20_000, verdict: "yes" as const },
  { amount: 60_000, verdict: "no" as const },
];
const PRICE = $(1_600_000);
const BASE = $(200_000);

describe("reconcileAdjustedSde", () => {
  it("computes adjusted SDE from the verdicts rather than trusting a claimed figure", () => {
    // yes: 30,000 + 20,000 = 50,000 · partial at half: 40,000 + 20,000 = 60,000
    const r = reconcileAdjustedSde(200_000, READ_A, -90_000);
    expect(r.defensibleTotal).toBe(110_000);
    expect(r.adjustedSde).toBe(310_000);
    expect(r.disagreesWithClaim).toBe(true);
  });
  it("does not flag a claimed figure that agrees within tolerance", () => {
    expect(reconcileAdjustedSde(200_000, [{ amount: 10_000, verdict: "yes" }], 210_400).disagreesWithClaim).toBe(false);
  });
  it("stays null when there is no base to adjust", () => {
    expect(reconcileAdjustedSde(null, [{ amount: 1, verdict: "yes" }], 5).adjustedSde).toBeNull();
  });
});

describe("computeDscrBand — when the verdict depends on judgement calls", () => {
  it("orders the band, and says NO GO when even the optimistic end misses", () => {
    const b = computeDscrBand(PRICE, BASE, READ_A);
    expect(b.conservative!).toBeLessThan(b.base!);
    expect(b.base!).toBeLessThan(b.optimistic!);
    expect(b.optimistic!).toBeLessThan(1.5);
    expect(b.verdict).toBe("no_go");
    expect(b.sensitiveToAddBacks).toBe(false);
  });

  it("downgrades a point-estimate GO to borderline when the band straddles the threshold", () => {
    const b = computeDscrBand(PRICE, BASE, READ_B);
    expect(b.base!).toBeGreaterThanOrEqual(1.5); // the point estimate alone would say GO
    expect(b.conservative!).toBeLessThan(1.5);
    expect(b.verdict).toBe("borderline");
    expect(b.sensitiveToAddBacks).toBe(true);
  });

  it("never lets two reads of the same schedule land on opposite decisions", () => {
    const a = computeDscrBand(PRICE, BASE, READ_A).verdict;
    const c = computeDscrBand(PRICE, BASE, READ_B).verdict;
    expect(a).toBe("no_go");
    expect(c).toBe("borderline");
    expect(c).not.toBe("go");
  });

  it("still says GO when even the conservative end clears the bar", () => {
    const b = computeDscrBand($(1_000_000), $(400_000), [{ amount: 50_000, verdict: "yes" }]);
    expect(b.verdict).toBe("go");
    expect(b.sensitiveToAddBacks).toBe(false);
  });

  it("still says NO GO when even the optimistic end fails", () => {
    expect(computeDscrBand($(3_000_000), $(100_000), [{ amount: 10_000, verdict: "partial" }]).verdict).toBe("no_go");
  });

  it("returns null rather than a guess when the price is unknown", () => {
    expect(computeDscrBand(null, BASE, READ_A).verdict).toBeNull();
  });
});

describe("scenarios", () => {
  it("recomputes every derived number from the inputs", () => {
    const s = runScenario({ name: "Base", priceMinor: $(1_000_000), sdeMinor: $(300_000) });
    const m = computeFinancialModel($(1_000_000), $(300_000));
    expect(s.dscr).toBe(m.dscr);
    expect(s.cashToCloseMinor).toBe(m.cashToCloseMinor);
    expect(s.autoDecision).toBe(m.verdict);
    expect(s.effectiveDecision).toBe(m.verdict);
  });
  it("a person's override wins over the arithmetic, and both are reported", () => {
    const s = runScenario({ name: "Stretch", priceMinor: $(2_000_000), sdeMinor: $(200_000), decisionOverride: "go", decisionNote: "Seller will carry a larger note." });
    expect(s.autoDecision).toBe("no_go");
    expect(s.effectiveDecision).toBe("go");
  });
  it("refuses legs that do not add up to the price", () => {
    expect(() => runScenario({ name: "Broken", priceMinor: $(1_000_000), sdeMinor: $(300_000), terms: { sbaPct: 0.7 } })).toThrow(/90% of the price, not 100%/);
  });
  it("refuses a nameless scenario and duplicate names", () => {
    expect(() => runScenario({ name: " ", priceMinor: 1, sdeMinor: 1 })).toThrow(/name/);
    expect(() => runScenarios([{ name: "A", priceMinor: 1, sdeMinor: 1 }, { name: "a", priceMinor: 1, sdeMinor: 1 }])).toThrow(/both called/);
  });
  it("an unknown SDE gives an unknown decision, not a no", () => {
    const s = runScenario({ name: "No earnings yet", priceMinor: $(1_000_000), sdeMinor: null });
    expect(s.autoDecision).toBeNull();
    expect(s.effectiveDecision).toBeNull();
  });
});
