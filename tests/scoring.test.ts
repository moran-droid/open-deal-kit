import { describe, expect, it } from "vitest";
import { toCanonicalListing, toCriteria } from "../src/input.js";
import {
  DEFAULT_SCORING_CONFIG,
  KNOCKOUT_EVALUATORS,
  RULE_REGISTRY,
  loadScoringConfig,
  score,
  scoreListing,
} from "../src/scoring/index.js";
import { mapRawSector } from "../src/taxonomy.js";
import type { BuyerCriteria, CanonicalListing } from "../src/types.js";

/* Every listing here is invented. */

const buyBox = {
  countries: ["US"],
  states: ["FL"],
  sectors: ["hvac", "plumbing", "construction", "services", "cleaning"],
  excludedSectors: ["convenience-gas", "bars-taverns"],
  currency: "USD",
  price: { min: 100_000, max: 2_000_000 },
  revenue: { min: 300_000 },
  sde: { min: 100_000 },
};
const criteria: BuyerCriteria = toCriteria(buyBox);
const config = loadScoringConfig(DEFAULT_SCORING_CONFIG);

function listing(over: Record<string, unknown> = {}): CanonicalListing {
  return toCanonicalListing({
    title: "Sample HVAC Co",
    description: "Residential HVAC service and installation.",
    category: "Building & Construction Service > Heating and Air Conditioning (HVAC)",
    country: "US",
    state: "FL",
    city: "Tampa",
    currency: "USD",
    askingPrice: 750_000,
    sde: 410_000,
    revenue: 1_400_000,
    ...over,
  });
}
const run = (l: CanonicalListing, c: BuyerCriteria = criteria, cfg = config) => score(l, l.metrics, c, cfg);

describe("config loading", () => {
  it("a rule with no onMissing policy fails to load", () => {
    expect(() => loadScoringConfig({ rules: { revenue_in_range: { weight: 20 } } })).toThrow();
  });
  it("an unknown rule id fails to load", () => {
    expect(() => loadScoringConfig({ rules: { made_up_rule: { weight: 5, onMissing: "ignore" } } })).toThrow(/unknown rule/);
  });
});

describe("unknown is never zero", () => {
  it("a listing with no revenue and no SDE is never rejected; the score reflects only what is known", () => {
    const r = run(listing({ revenue: undefined, sde: undefined }));
    expect(r.status).not.toBe("rejected");
    expect(r.unknowns.map((u) => u.rule)).toEqual(expect.arrayContaining(["revenue_in_range"]));
    expect(r.score).not.toBe(0);
  });

  it("null, 0, a blank string and 'N/A' are all 'not disclosed' — none of them is a zero", () => {
    for (const blank of [null, 0, "", "N/A", "not disclosed"]) {
      const l = listing({ revenue: blank });
      const m = l.metrics.find((x) => x.metric === "gross_revenue")!;
      expect(m.disclosure, String(blank)).toBe("not_disclosed");
      expect(m.amountMinor, String(blank)).toBeNull();
      const r = run(l);
      expect(r.status, String(blank)).not.toBe("rejected");
      expect(r.reasons.join(" "), String(blank)).not.toMatch(/Revenue \$0/);
      expect(r.unknowns.some((u) => u.missingInput === "gross_revenue"), String(blank)).toBe(true);
    }
  });

  it("a hidden revenue does not score like a low revenue", () => {
    const hidden = run(listing({ revenue: null }));
    const low = run(listing({ revenue: 50_000 }));
    expect(low.reasons.join(" ")).toMatch(/Revenue \$50k is below your \$300k minimum/);
    expect(hidden.score!).toBeGreaterThan(low.score!);
    expect(hidden.coverage).toBeLessThan(low.coverage);
  });

  it("price on request is not rejected and stays visible for review", () => {
    const r = run(listing({ askingPrice: "Price on request" }));
    expect(r.status).toBe("needs_review");
    expect(r.unknowns.some((u) => u.missingInput === "asking_price")).toBe(true);
    expect(r.reasons.join(" ")).toMatch(/available on request/);
  });

  it("a GBP figure is unknown against USD bounds — never converted or zeroed", () => {
    const r = run(listing({ currency: "GBP" }));
    expect(r.status).not.toBe("rejected");
    expect(r.reasons.join(" ")).toMatch(/GBP/);
  });

  it("a number with no currency is a warning and an unknown, never assumed to be USD", () => {
    const r = scoreListing(
      { title: "Sample HVAC Co", category: "HVAC", country: "US", state: "FL", askingPrice: 750_000, sde: 410_000 },
      buyBox,
    );
    expect(r.warnings.join(" ")).toMatch(/no currency/);
    expect(r.unknowns.some((u) => u.missingInput === "asking_price")).toBe(true);
    expect(r.status).not.toBe("rejected");
  });

  it("negative earnings are a real number, not a blank", () => {
    const l = listing({ sde: -40_000 });
    expect(l.metrics.find((m) => m.metric === "sde")!.amountMinor).toBe("-4000000");
  });
});

describe("undisclosed SDE is estimated from the asking price — and says so", () => {
  it("an estimate that clears the floor passes, labelled as an estimate", () => {
    const r = run(listing({ sde: null }));
    expect(r.reasons.join(" ")).toMatch(/SDE undisclosed — estimated \$250k from the \$750k asking price at 3x/);
    expect(r.reasons.join(" ")).toMatch(/Confirm with the broker/);
  });
  it("an estimate below the floor is held for review, never rejected", () => {
    const r = run(listing({ sde: null, askingPrice: 240_000 }));
    expect(r.status).toBe("needs_review");
    expect(r.reasons.join(" ")).toMatch(/Held for review rather than rejected on an estimate/);
  });
});

describe("knockouts", () => {
  it("an excluded industry is rejected with a recorded reason", () => {
    const r = run(listing({ title: "Sample Fuel Stop", category: "Gas Stations", description: null }));
    expect(r.status).toBe("rejected");
    expect(r.score).toBe(0);
    expect(r.reasons[0]).toMatch(/excluded-industry/i);
  });

  it("over max price is rejected with a reason", () => {
    const r = run(listing({ askingPrice: 25_500_000 }));
    expect(r.status).toBe("rejected");
    expect(r.reasons[0]).toMatch(/above your \$2M maximum/);
  });

  it("wrong country is rejected; UNKNOWN country is not", () => {
    expect(run(listing({ country: "CA", state: "ON", city: "Toronto" })).status).toBe("rejected");
    expect(run(listing({ country: null, state: null, city: null })).status).not.toBe("rejected");
  });

  it("wrong STATE is rejected, not merely marked down", () => {
    const r = run(listing({ state: "TX", city: "Dallas" }));
    expect(r.status).toBe("rejected");
    expect(r.score).toBe(0);
    expect(r.reasons[0]).toMatch(/outside your FL focus/);
  });

  it("the same listing in the RIGHT state still qualifies — the knockout is not over-broad", () => {
    expect(run(listing()).status).toBe("qualified");
  });

  it("UNKNOWN state is not rejected — it flows to review, like unknown country", () => {
    expect(run(listing({ state: null, city: null })).status).not.toBe("rejected");
  });

  it("a nationwide buyer (no states named) is unaffected by the state knockout", () => {
    const nationwide = toCriteria({ ...buyBox, states: undefined });
    expect(run(listing({ state: "TX", city: "Dallas" }), nationwide).status).not.toBe("rejected");
  });

  it("the knockout can be switched off per config, leaving state as a soft weight", () => {
    const soft = loadScoringConfig({
      ...DEFAULT_SCORING_CONFIG,
      knockouts: { ...DEFAULT_SCORING_CONFIG.knockouts, wrongState: false },
    });
    expect(run(listing({ state: "TX", city: "Dallas" }), criteria, soft).status).not.toBe("rejected");
  });

  it("a config that leaves a knockout flag out picks up its default", () => {
    const { wrongState: _omit, ...partial } = DEFAULT_SCORING_CONFIG.knockouts as Record<string, boolean>;
    const cfg = loadScoringConfig({ ...DEFAULT_SCORING_CONFIG, knockouts: partial });
    expect(cfg.knockouts.wrongState).toBe(true);
    expect(run(listing({ state: "TX", city: "Dallas" }), criteria, cfg).status).toBe("rejected");
  });

  it("an excluded keyword is a knockout: the listing is rejected, not merely marked down", () => {
    const l = listing({ title: "Sample Insurance Agency", description: "An independent insurance agency.", category: "Business Service" });
    const r = run(l, toCriteria({ ...buyBox, excludedKeywords: ["insurance agency"] }));
    expect(r.status).toBe("rejected");
    expect(r.reasons.join(" ")).toMatch(/insurance agency/i);
  });
});

describe("qualified listings explain themselves", () => {
  it("a well-matching listing is qualified with plain-English reasons", () => {
    const r = run(listing());
    expect(r.status).toBe("qualified");
    expect(r.score).toBeGreaterThanOrEqual(70);
    expect(r.coverage).toBe(1);
    const text = r.reasons.join("; ");
    expect(text).toMatch(/Revenue \$1\.4M is in range/);
    expect(text).toMatch(/SDE \$410k is in range/);
    expect(text).toMatch(/HVAC is a target sector/);
    expect(text).toMatch(/Tampa \(FL\) is within your FL focus/);
  });

  it("every score carries at least one reason", () => {
    for (const over of [{}, { askingPrice: null }, { state: "TX" }, { category: "Gas Stations" }, { title: "", description: null, category: null }]) {
      expect(run(listing(over)).reasons.length).toBeGreaterThan(0);
    }
  });

  it("a listing that discloses almost nothing can score 100 — and coverage says how little was checked", () => {
    const r = run(listing({ askingPrice: undefined, sde: undefined, revenue: undefined }));
    expect(r.score).toBe(100);
    expect(r.coverage).toBeLessThan(0.5);
    expect(r.status).toBe("needs_review");
  });
});

describe("a keyword the buyer ruled out counts against a listing", () => {
  const input = (l: CanonicalListing, c: unknown) => ({ listing: l, metrics: l.metrics, criteria: c as BuyerCriteria });
  const insurance = listing({ title: "Sample Insurance Agency", description: "A book of business in the insurance agency space.", category: null });
  const c = { countries: ["US"], currency: "USD", excludedKeywords: ["insurance agency"] };

  it("fails a listing that mentions an excluded term", () => {
    const r = RULE_REGISTRY.excluded_keyword(input(insurance, c));
    expect(r.verdict).toBe("fail");
    if (r.verdict !== "skip") expect(r.reason).toContain("ruled out");
  });
  it("passes a listing that mentions none of them", () => {
    const l = listing({ title: "Sample Marketing Agency", description: "SEO and paid ads.", category: null });
    expect(RULE_REGISTRY.excluded_keyword(input(l, c)).verdict).toBe("pass");
  });
  it("skips entirely when the buyer ruled nothing out", () => {
    expect(RULE_REGISTRY.excluded_keyword(input(insurance, { countries: ["US"], currency: "USD" })).verdict).toBe("skip");
  });
});

describe("a named target sector is a requirement, not a preference", () => {
  const input = (l: CanonicalListing, c: unknown) => ({ listing: l, metrics: l.metrics, criteria: c as BuyerCriteria });
  const c = { countries: ["US"], currency: "USD", sectors: ["hvac"] };

  it("fails a listing in a different, known sector", () => {
    const l = listing({ title: "A Business", category: "Food & Beverage", description: null });
    expect(RULE_REGISTRY.sector_match(input(l, c)).verdict).toBe("fail");
  });
  it("returns unknown — never fail — when the sector cannot be classified", () => {
    const l = listing({ title: "A Business", category: "Zorbleflop Emporium", description: null });
    expect(RULE_REGISTRY.sector_match(input(l, c)).verdict).toBe("unknown");
  });
  it("is wired as a knockout, which fires only on fail", () => {
    expect(KNOCKOUT_EVALUATORS.wrongSector).toBe(RULE_REGISTRY.sector_match);
  });
  it("skips entirely when the buy box names no sectors", () => {
    const l = listing({ category: "Food & Beverage" });
    expect(RULE_REGISTRY.sector_match(input(l, { countries: ["US"], currency: "USD" })).verdict).toBe("skip");
  });
});

describe("published numbers that contradict each other", () => {
  const coherent = (over: Record<string, unknown>) => {
    const l = listing({ askingPrice: undefined, sde: undefined, revenue: undefined, ...over });
    return RULE_REGISTRY.price_coherent({ listing: l, metrics: l.metrics, criteria });
  };

  it("flags a $5 asking price against $1.2M of SDE", () => {
    expect(coherent({ askingPrice: 5, sde: 1_200_000 }).verdict).toBe("unknown");
  });
  it("flags 0.17x SDE — nothing trades there — and routes it to review, not rejection", () => {
    const r = coherent({ askingPrice: 150_000, sde: 900_000 });
    expect(r.verdict).toBe("unknown");
    if (r.verdict === "unknown") {
      expect(r.reason).toContain("disagree");
      expect(r.missingInput).toBe("credible_price");
    }
  });
  it("accepts an ordinary 3x", () => {
    expect(coherent({ askingPrice: 900_000, sde: 300_000 }).verdict).toBe("pass");
  });
  it("accepts an aggressive 8x — expensive is a negotiation, not an error", () => {
    expect(coherent({ askingPrice: 2_400_000, sde: 300_000 }).verdict).toBe("pass");
  });
  it("says nothing when there is no price, or no earnings, to check", () => {
    expect(coherent({ sde: 300_000 }).verdict).toBe("skip");
    expect(coherent({ askingPrice: 900_000 }).verdict).toBe("skip");
  });
  it("falls back to revenue on a wider band when SDE is absent", () => {
    expect(coherent({ askingPrice: 500_000, revenue: 1_000_000 }).verdict).toBe("pass");
    expect(coherent({ askingPrice: 5, revenue: 1_000_000 }).verdict).toBe("unknown");
  });
  it("a listing whose numbers disagree goes to review even though every range rule passes", () => {
    const r = run(listing({ askingPrice: 150_000, sde: 900_000 }));
    expect(r.status).toBe("needs_review");
  });
});

describe("the generic services bucket is a fallback, not a peer", () => {
  it("drops the generic bucket when a real trade matched", () => {
    expect(mapRawSector("Building & Construction Service")).toEqual(["construction"]);
    expect(mapRawSector("Moving & Storage Service")).toEqual(["moving-storage"]);
  });
  it("still uses it when nothing more specific matched", () => {
    expect(mapRawSector("Business Service")).toEqual(["services"]);
    expect(mapRawSector("Professional Service")).toEqual(["services"]);
  });
  it("never returns a trade and the catch-all together", () => {
    for (const path of ["Building & Construction Service", "Cleaning Service", "Automotive Repair Service", "Pet Grooming Services", "Financial Services"]) {
      const got = mapRawSector(path);
      if (got.length > 1 || !got.includes("services")) expect(got).not.toContain("services");
    }
  });
  it("leaves an unrecognisable path unknown rather than bucketing it", () => {
    expect(mapRawSector("Zorbleflop Emporium")).toEqual([]);
  });
  it("keeps returning several genuine trades when a path spans them", () => {
    const got = mapRawSector("Heating & Air Conditioning and Plumbing");
    expect(got).toContain("hvac");
    expect(got).toContain("plumbing");
  });
  it("'owner financing' in a title is not a financial-services business", () => {
    expect(mapRawSector("Sample Resale Shop, owner financing available")).not.toContain("financial-services");
    expect(mapRawSector("Sample Insurance Agency")).toContain("financial-services");
    expect(mapRawSector("Financial Services > Accounting and Tax Practices")).toContain("financial-services");
  });
});

describe("buy box input", () => {
  it("converts dollars to minor units", () => {
    expect(criteria.priceMaxMinor).toBe(200_000_000);
    expect(criteria.sdeMinMinor).toBe(10_000_000);
  });
  it("normalises case: 'HVAC' and 'fl' are understood", () => {
    const c = toCriteria({ countries: ["us"], states: ["fl", "US-GA"], sectors: ["HVAC", "Pest Control"], currency: "usd" });
    expect(c.countries).toEqual(["US"]);
    expect(c.states).toEqual(["FL", "GA"]);
    expect(c.sectors).toEqual(["hvac", "pest-control"]);
    expect(c.currency).toBe("USD");
  });
  it("refuses a sector it does not know, naming the valid ones — a typo must not silently reject every listing", () => {
    expect(() => toCriteria({ countries: ["US"], currency: "USD", sectors: ["home services"] })).toThrow(/not a known sector.*hvac/s);
  });
  it("refuses a misspelt field instead of ignoring it", () => {
    expect(() => toCriteria({ countries: ["US"], currency: "USD", maxPrice: 1 })).toThrow();
    expect(() => toCanonicalListing({ title: "x", asking_price: 5 })).toThrow();
  });
  it("accepts criteria already in minor units", () => {
    const c = toCriteria({ countries: ["US"], currency: "USD", priceMaxMinor: 100_000_00 });
    expect(c.priceMaxMinor).toBe(100_000_00);
  });
});

describe("scoreListing — the friendly entry point", () => {
  it("scores plain JSON with the default config", () => {
    const r = scoreListing(
      { title: "Sample HVAC Co", category: "HVAC", country: "US", state: "FL", city: "Tampa", currency: "USD", askingPrice: "$750,000", sde: "410k", revenue: 1_400_000 },
      buyBox,
    );
    expect(r.status).toBe("qualified");
    expect(r.warnings).toEqual([]);
  });
});

describe("an industry that cannot be classified is unknown — never the wrong industry", () => {
  const trades = { countries: ["US"], states: ["FL"], sectors: ["hvac", "plumbing"], currency: "USD", price: { max: 2_000_000 }, sde: { min: 100_000 } };
  const base = { title: "Sample HVAC Co", country: "US", state: "FL", city: "Tampa", currency: "USD", askingPrice: 750_000, sde: 410_000, revenue: 1_400_000 };

  it("an unrecognised category goes to review, not to rejected", () => {
    const r = scoreListing({ ...base, category: "Mechanical" }, trades);
    expect(r.status).toBe("needs_review");
    expect(r.reasons.join(" ")).toMatch(/could not be classified/);
    expect(r.unknowns.some((u) => u.missingInput === "sector")).toBe(true);
  });

  it("a listing with no category at all goes to review too", () => {
    const r = scoreListing(base, trades);
    expect(r.status).toBe("needs_review");
    expect(r.coverage).toBeLessThan(1);
  });

  it("words in a title are not read as an industry", () => {
    for (const title of ["Sample Fire Prevention Co", "Spacious Sample Warehouse Co", "Sample Automation Co", "Sample Carpet Co"]) {
      expect(toCanonicalListing({ title }).sectors, title).toEqual([]);
      expect(scoreListing({ ...base, title }, trades).status, title).not.toBe("rejected");
    }
  });

  it("a category that names a different industry is still a definite fail", () => {
    expect(scoreListing({ ...base, category: "Food & Beverage > Coffee Shops" }, trades).status).toBe("rejected");
  });

  it("a buyer who targets a catch-all bucket with no keywords is taken at their word", () => {
    const r = scoreListing(
      { ...base, title: "Sample Web Co", description: "An online business.", category: "Internet Related" },
      { countries: ["US"], currency: "USD", sectors: ["online-technology"] },
    );
    expect(r.status).not.toBe("rejected");
    expect(r.reasons.join(" ")).toMatch(/Online Technology is a target sector/);
  });

  it("with keywords, the catch-all bucket alone is not enough — the listing has to say what it is", () => {
    const box = { countries: ["US"], currency: "USD", sectors: ["online-technology"], keywords: ["marketing agency"] };
    expect(scoreListing({ ...base, title: "Sample Online Apparel Brand", description: "Direct-to-consumer apparel.", category: "Internet Related" }, box).status).toBe("rejected");
    expect(scoreListing({ ...base, title: "Sample Marketing Agency", description: "", category: "Internet Related" }, box).status).not.toBe("rejected");
  });
});
