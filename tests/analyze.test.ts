import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyzeDeal } from "../src/analysis/analyze.js";
import { draftLoi, LOI_SECTIONS } from "../src/analysis/loi.js";
import { formatAnalysis } from "../src/format.js";

const example = () => JSON.parse(readFileSync(new URL("../examples/deal.json", import.meta.url), "utf8"));

describe("analyzeDeal", () => {
  it("runs the model in plain dollars", () => {
    const a = analyzeDeal({ name: "Sample Co", askingPrice: 1_000_000, sde: 300_000 });
    expect(a.price).toBe(1_000_000);
    expect(a.priceSource).toBe("asking");
    expect(a.sdeSource).toBe("stated");
    expect(a.financing.loan.principal).toBe(800_000);
    expect(a.financing.sellerNote.principal).toBe(100_000);
    expect(a.financing.buyerEquity).toBe(100_000);
    expect(a.financing.loan.monthlyPayment).toBeCloseTo(11020, 0);
    expect(a.dscr).toBeCloseTo(300_000 / a.financing.annualDebtService, 2);
    expect(a.verdict).toBe("go");
    expect(a.multiple).toBe(3.33);
  });

  it("uses the offer price when one is given", () => {
    const a = analyzeDeal({ askingPrice: 1_000_000, offerPrice: 900_000, sde: 300_000 });
    expect(a.price).toBe(900_000);
    expect(a.priceSource).toBe("offer");
  });

  it("a missing SDE is UNKNOWN — not a no, and never a zero", () => {
    for (const sde of [null, undefined, 0]) {
      const a = analyzeDeal({ name: "Sample Co", askingPrice: 1_200_000, sde });
      expect(a.verdict).toBe("unknown");
      expect(a.dscr).toBeNull();
      expect(a.sde).toBeNull();
      expect(a.cashFlowAfterDebt).toBeNull();
      expect(a.maxPriceAtThreshold).toBeNull();
      expect(a.model.sdeMinor).toBeNull();
      expect(a.notes.join(" ")).toMatch(/Unknown is not a 'no'/);
      const text = formatAnalysis(a);
      expect(text).toMatch(/SDE:\s+unknown/);
      expect(text).toMatch(/DSCR:\s+unknown/);
      expect(text).not.toMatch(/NO GO/);
      expect(text).not.toMatch(/\$0\b/);
    }
  });

  it("a missing price is unknown too", () => {
    const a = analyzeDeal({ sde: 300_000 });
    expect(a.verdict).toBe("unknown");
    expect(a.price).toBeNull();
    expect(a.model.purchasePriceMinor).toBeNull();
    expect(formatAnalysis(a)).not.toMatch(/\$0\b/);
    // The earnings alone still say what price they would support.
    expect(a.maxPriceAtThreshold).toBeGreaterThan(900_000);
  });

  it("computes its own adjusted SDE from base earnings and add-back verdicts", () => {
    const a = analyzeDeal(example());
    // 300,000 + yes (90,000 + 18,000) + half of partial (40,000 + 50,000) = 453,000
    expect(a.addBacks!.defensibleTotal).toBe(153_000);
    expect(a.sde).toBe(453_000);
    expect(a.sdeSource).toBe("adjusted");
    expect(a.addBacks!.statedSde).toBe(480_000);
    expect(a.addBacks!.disagreesWithStated).toBe(true);
    expect(a.addBacks!.band.conservative!).toBeLessThan(a.addBacks!.band.optimistic!);
    expect(a.financing.cashToClose).toBe(145_000 + 60_000 + 20_000);
  });

  it("says borderline when the add-back judgement decides the answer", () => {
    const a = analyzeDeal({
      askingPrice: 1_600_000,
      baseEarnings: 200_000,
      addBacks: [
        { amount: 150_000, verdict: "partial" },
        { amount: 170_000, verdict: "yes" },
      ],
    });
    expect(a.dscr!).toBeGreaterThanOrEqual(1.5); // the base case alone would say GO
    expect(a.verdict).toBe("borderline");
    expect(a.addBacks!.band.sensitiveToAddBacks).toBe(true);
  });

  it("the highest supportable price sits on the threshold", () => {
    const a = analyzeDeal({ askingPrice: 1_000_000, sde: 300_000 });
    const at = analyzeDeal({ askingPrice: a.maxPriceAtThreshold, sde: 300_000 });
    expect(at.dscr!).toBeGreaterThanOrEqual(1.5);
    expect(at.dscr!).toBeLessThan(1.51);
  });

  it("runs scenarios on top of the base deal", () => {
    const a = analyzeDeal(example());
    expect(a.scenarios.map((s) => s.name)).toEqual(["Offer at 1.3M", "More seller note", "25-year loan (with real estate)"]);
    expect(a.scenarios[0].price).toBe(1_300_000);
    expect(a.scenarios[0].dscr!).toBeGreaterThan(a.dscr!);
    expect(a.scenarios[2].annualDebtService).toBeLessThan(a.financing.annualDebtService);
    // Working capital and fees carry over from the base terms.
    expect(a.scenarios[1].cashToClose).toBe(a.financing.cashToClose);
  });

  it("refuses financing that does not add up to the price", () => {
    expect(() => analyzeDeal({ askingPrice: 1_000_000, sde: 300_000, terms: { sbaPct: 0.9 } })).toThrow(/110% of the price/);
  });

  it("refuses a misspelt field instead of ignoring it", () => {
    expect(() => analyzeDeal({ askingPrice: 1_000_000, SDE: 300_000 })).toThrow();
  });
});

describe("draftLoi", () => {
  const opts = { buyerName: "Alex Sample", today: "2026-01-15" };

  it("produces the thirteen sections in order, eleven of them numbered", () => {
    const d = draftLoi(example(), opts);
    expect(d.sections.map((s) => s.title)).toEqual([...LOI_SECTIONS]);
    expect(d.markdown).toMatch(/^# Letter of Intent for the Acquisition of Sample HVAC Co/);
    expect(d.markdown).toMatch(/## 1\. Purchase Price and Payment Terms/);
    expect(d.markdown).toMatch(/## 11\. Signatures/);
    expect(d.markdown).not.toMatch(/## 12\./);
  });

  it("states the price and the financing split from the model", () => {
    const d = draftLoi(example(), opts);
    expect(d.markdown).toContain("$1,450,000");
    expect(d.markdown).toContain("$1,160,000");
    expect(d.markdown).toMatch(/Seller note:\*\* \$145,000/);
    expect(d.markdown).toMatch(/DSCR\) is 1\.69x/);
    expect(d.markdown).toContain("January 15, 2026");
  });

  it("turns each named risk into a protective term, and always adds transition and non-compete", () => {
    const d = draftLoi(example(), opts);
    const risk = d.sections[3].body_md;
    expect(risk).toMatch(/A\) License transfer.*escrow/s);
    expect(risk).toMatch(/Key employee retention/);
    expect(risk).toMatch(/Customer concentration/);
    // A 'partial' add-back brings earnings verification in without being asked.
    expect(risk).toMatch(/Earnings verification/);
    expect(risk).toMatch(/Seller transition/);
    expect(risk).toMatch(/Non-compete/);
  });

  it("is from the buyer alone — no adviser or firm is named", () => {
    const d = draftLoi(example(), opts);
    expect(d.markdown).not.toMatch(/acquisitions\.com/i);
    expect(d.markdown).not.toMatch(/open-deal-kit/i);
    expect(d.markdown).toContain("**From:** Alex Sample");
  });

  it("lists what a person still has to fill in", () => {
    const d = draftLoi({ name: "Sample Co", askingPrice: 900_000, sde: null }, opts);
    expect(d.open_items.join(" ")).toMatch(/Seller's name is unknown/);
    expect(d.open_items.join(" ")).toMatch(/SDE is unknown/);
    expect(d.markdown).not.toMatch(/\$0\b/);
    expect(d.markdown).toMatch(/subject to verification of earnings/);
    expect(d.disclaimer).toMatch(/not legal or financial advice/);
  });

  it("will not draft an offer around an unknown price", () => {
    expect(() => draftLoi({ name: "Sample Co", sde: 300_000 }, opts)).toThrow(/needs a price/);
  });

  it("is reproducible: same inputs, same letter", () => {
    expect(draftLoi(example(), opts).markdown).toBe(draftLoi(example(), opts).markdown);
  });
});
