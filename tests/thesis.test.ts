import { describe, expect, it } from "vitest";
import { KNOCKOUT_EVALUATORS, thesisKeywordHit } from "../src/scoring/index.js";

/*
 * Is this even the right kind of business?
 *
 * Without the off-thesis rule, a pest control company can qualify against a
 * digital-marketing buy box on price, state and SDE alone, with its own
 * reason list saying "No mention of 'marketing', 'seo'…". Every listing in
 * this file is invented.
 */
const run = (listing: Record<string, unknown>, criteria: Record<string, unknown>) =>
  KNOCKOUT_EVALUATORS.offThesis({ listing, criteria } as never);

const MARKETING = {
  keywords: ["marketing", "seo", "digital agency", "lead generation"],
  sectors: ["media-communication", "online-technology"],
};
const TRADES = { keywords: [], sectors: ["hvac", "plumbing"] };

describe("the off-thesis rule", () => {
  it("fails a business that matches neither the industry nor any keyword", () => {
    const r = run(
      { title: "Sample Pest Control Co | Route-Based", descriptionText: "Route-based pest control.", sectorRawPath: "Business Service", sectors: ["services"] },
      MARKETING,
    );
    expect(r.verdict).toBe("fail");
    expect("reason" in r && r.reason).toMatch(/not what you are looking for/i);
  });

  it("passes on a keyword hit even when the taxonomy filed it under a generic bucket", () => {
    const r = run(
      { title: "Sample Digital Marketing Agency", descriptionText: "SEO and paid media.", sectorRawPath: "Business Service", sectors: ["services"] },
      MARKETING,
    );
    expect(r.verdict).toBe("pass");
    expect("reason" in r && r.reason).toMatch(/marketing/i);
  });

  it("passes on a named-trade sector hit even when no keyword appears", () => {
    const r = run({ title: "Profitable business for sale", descriptionText: "", sectorRawPath: "", sectors: ["hvac"] }, TRADES);
    expect(r.verdict).toBe("pass");
  });

  it("stays silent when the buy box states no thesis at all", () => {
    expect(run({ title: "Anything", sectors: [] }, { keywords: [], sectors: [] }).verdict).toBe("skip");
  });

  it("says unknown, not fail, when the listing gives nothing to read", () => {
    const r = run({ title: "", descriptionText: "", sectorRawPath: "", sectors: [] }, MARKETING);
    expect(r.verdict).toBe("unknown");
  });

  it("fails plainly unrelated businesses", () => {
    for (const title of [
      "Sample Smokehouse BBQ Restaurant",
      "Sample Window Cleaning Co",
      "Sample Veterinary Practice",
      "Sample Linehaul Trucking Routes",
      "Sample Bed & Breakfast, 7 Suites",
    ]) {
      const r = run({ title, descriptionText: "", sectorRawPath: "", sectors: ["services"] }, MARKETING);
      expect(r.verdict, title).toBe("fail");
    }
  });
});

describe("a catch-all sector is not a thesis match", () => {
  it("fails an HVAC contractor that only matches the generic services bucket", () => {
    const r = run(
      { title: "Sample HVAC Co | Turnkey Operations", descriptionText: "Residential and commercial HVAC.", sectorRawPath: "Business Service", sectors: ["services"] },
      { keywords: ["marketing", "seo"], sectors: ["services"] },
    );
    expect(r.verdict).toBe("fail");
  });

  it("still passes on a NAMED trade the buy box asked for", () => {
    const r = run({ title: "Business for sale", descriptionText: "", sectorRawPath: "", sectors: ["plumbing"] }, { keywords: ["marketing"], sectors: ["services", "plumbing"] });
    expect(r.verdict).toBe("pass");
  });

  it("lets a catch-all listing earn its pass on a keyword instead", () => {
    const r = run({ title: "Full-service marketing agency", descriptionText: "", sectorRawPath: "", sectors: ["services"] }, { keywords: ["marketing"], sectors: ["services"] });
    expect(r.verdict).toBe("pass");
  });

  it("fails an online apparel brand that only matches the online bucket", () => {
    const r = run({ title: "Sample Online Apparel Brand", descriptionText: "Direct-to-consumer apparel.", sectorRawPath: "Internet Related", sectors: ["online-technology"] }, MARKETING);
    expect(r.verdict).toBe("fail");
  });

  it("still passes a marketing agency filed under the online bucket, on its keyword", () => {
    const r = run({ title: "Sample Digital Marketing & Lead Generation Agency", descriptionText: "", sectorRawPath: "Internet Related", sectors: ["online-technology"] }, MARKETING);
    expect(r.verdict).toBe("pass");
  });
});

/*
 * Where a keyword has to appear to count. Nearly every listing mentions
 * "marketing" somewhere; a listing says what it IS in its title, its
 * category and its opening line.
 */
const kws = ["marketing", "advertising", "advertis", "seo", "ppc", "lead generation", "accounting", "cpa", "web design"];

describe("thesisKeywordHit", () => {
  it("the title or the category is enough", () => {
    expect(thesisKeywordHit({ title: "Sample Digital Marketing Agency | Recurring Revenue", sector: null, description: "" }, kws)).toMatchObject({ keyword: "marketing", where: "title" });
    expect(thesisKeywordHit({ title: "Agency | Monthly Retainers", sector: "Service Businesses > Advertising & Marketing", description: "" }, kws)?.where).toBe("category");
  });
  it("the opening of the description is enough", () => {
    expect(thesisKeywordHit({ title: "Agency | 60 Clients", sector: null, description: "An SEO and paid search agency working with home-services companies. In business for ten years." }, kws)?.where).toBe("opening");
  });
  it("a passing mention in the body is not", () => {
    expect(thesisKeywordHit({ title: "Sample Linehaul Trucking Routes", sector: "Business Service", description: "x".repeat(500) + " with bookkeeping and accounting handled by an outside firm." }, kws)).toBeNull();
    expect(thesisKeywordHit({ title: "Sample Pile Driving Contractor", sector: "Building & Construction Service", description: "y".repeat(500) + " new work arrives through referrals and very little marketing." }, kws)).toBeNull();
  });
  it("a body that talks about its own marketing is not an agency — every e-commerce brand does", () => {
    const d = "z".repeat(400) + " An in-house team handles SEO, PPC and email marketing for the brand, which brings in a third of orders.";
    expect(thesisKeywordHit({ title: "Sample Skincare eCommerce Brand | Repeat Buyers", sector: null, description: d }, kws)).toBeNull();
  });
  it("the opening has to say WHAT IT IS, not merely use the word", () => {
    expect(thesisKeywordHit({ title: "Sample Garage Door Service Co", sector: "Building & Construction Service", description: "A garage door installation and repair business that has grown steadily while spending almost nothing on marketing." }, kws)).toBeNull();
    expect(thesisKeywordHit({ title: "Agency | 60 Clients", sector: null, description: "A performance-marketing / lead-gen agency that buys ad traffic for insurers." }, kws)?.where).toBe("opening");
    expect(thesisKeywordHit({ title: "Small business with steady cash flow", sector: null, description: "A small firm specializing in web design and brand identity for local shops." }, kws)?.where).toBe("opening");
  });
  it("a category alone is not enough when the listing's own words do not back it up", () => {
    expect(thesisKeywordHit({ title: "Sample Regulatory Consulting Firm", sector: "Services > Advertising & Marketing", description: "The company is a small advisory firm that helps medical-device makers plan and file their regulatory submissions." }, kws)).toBeNull();
    expect(thesisKeywordHit({ title: "B2B Go-To-Market Agency", sector: "Services > Advertising & Marketing", description: "We plan and run content marketing and outbound campaigns for software firms." }, kws)?.where).toBe("category");
  });
  it("short keywords match whole words, so 'cpa' is not CPAP and 'seo' is not Seoul", () => {
    expect(thesisKeywordHit({ title: "CPAP Supply Store in Seoul Plaza", sector: null, description: "" }, kws)).toBeNull();
    expect(thesisKeywordHit({ title: "Sample CPA Firm", sector: null, description: "" }, kws)?.keyword).toBe("cpa");
    expect(thesisKeywordHit({ title: "Outdoor Advertiser Network", sector: null, description: "" }, kws)?.keyword).toBe("advertis");
  });
});
