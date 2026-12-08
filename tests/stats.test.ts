import { describe, expect, it } from "vitest";
import {
  askingMultiples,
  computeStats,
  dedupe,
  median,
  quartiles,
  sectorOf,
  tradeOf,
  SECTORS,
  TRADES,
  type StatsRow,
} from "../src/stats/askingMultiples.js";
import { parseCsv } from "../src/stats/csv.js";

/*
 * Everything that could mislead a reader of the statistics is pinned here:
 * cross-listings counted twice, a category with a trailing space landing in
 * "other", a data error (a 12-dollar asking price against 400K of SDE)
 * dragging the median, a blank cell read as zero, and a cell with too few
 * listings being published at all. All rows are invented.
 */

const NOW = new Date("2026-03-15T12:00:00Z");
const iso = (dt: Date) => dt.toISOString().slice(0, 10);
const d = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * 86_400_000);

let seq = 0;
function row(over: Partial<StatsRow>): StatsRow {
  seq += 1;
  return {
    title: `Listing ${seq}`, description: null, region: "US-FL", category: "Food & Beverage", source: "site-a",
    firstSeen: d(10), asking: 1_000_000, sde: 300_000, revenue: 2_000_000, ...over,
  };
}

describe("sectorOf", () => {
  it("maps category paths to the twelve plain sectors, trailing spaces and all", () => {
    expect(sectorOf("Food & Beverage")).toBe("food_beverage");
    expect(sectorOf("Business Service ")).toBe("business_services");
    expect(sectorOf("Ecommerce > Apparel")).toBe("online");
    expect(sectorOf("Building & Construction Service")).toBe("construction");
    expect(sectorOf("Moving, Storage & Delivery")).toBe("transport_logistics");
    expect(sectorOf("Home & Garden")).toBe("home_services");
    expect(sectorOf("Auto & Automotive")).toBe("auto");
    expect(sectorOf("Health & Medical")).toBe("healthcare");
    expect(sectorOf("Professional Service")).toBe("professional_services");
    expect(sectorOf("Retail Stores")).toBe("retail");
    expect(sectorOf("Manufacturing ")).toBe("manufacturing");
  });
  it("sends a blank path, or a title masquerading as a category, to other", () => {
    expect(sectorOf(null)).toBe("other");
    expect(sectorOf("")).toBe("other");
    expect(sectorOf("Sample Clinic – High Profits For Sale")).toBe("other");
  });
  it("every sector key in the mapping has a label", () => {
    for (const key of new Set(Object.values(SECTORS.map))) expect(SECTORS.labels[key]).toBeTruthy();
  });
});

describe("median and quartiles", () => {
  it("interpolate the usual way", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(quartiles([1, 2, 3, 4, 5, 6, 7, 8])).toEqual({ q1: 2.75, median: 4.5, q3: 6.25 });
    expect(median([])).toBeNull();
  });
});

describe("dedupe", () => {
  it("drops a cross-listing: same title, same state, asking within 1%, keeping the first seen", () => {
    const a = row({ source: "site-a", title: "Sample HVAC Company", asking: 1_000_000, firstSeen: d(20) });
    const b = row({ source: "site-b", title: "Sample  HVAC Company!", asking: 1_009_000, firstSeen: d(5) });
    const c = row({ title: "Sample HVAC Company", asking: 1_200_000 }); // 20% apart: a different business
    const e = row({ title: "Sample HVAC Company", asking: 1_000_000, region: "US-TX" });
    expect(dedupe([a, b, c, e])).toEqual([a, c, e]);
  });
});

describe("computeStats", () => {
  function fixture(): StatsRow[] {
    const rows: StatsRow[] = [];
    // 20 food & beverage listings in Florida, asking 500K..1.45M, SDE = asking/3 (3.0x), revenue = asking (1.0x).
    for (let i = 0; i < 20; i++) {
      const asking = 500_000 + i * 50_000;
      rows.push(row({ asking, sde: Math.round(asking / 3), revenue: asking, firstSeen: d(5 + i) }));
    }
    // 16 healthcare listings in Texas, 200 days ago (outside the trailing 90 days), SDE 4x, no revenue.
    for (let i = 0; i < 16; i++) {
      const asking = 2_000_000 + i * 100_000;
      rows.push(row({ category: "Health & Medical", region: "US-TX", asking, sde: asking / 4, revenue: null, firstSeen: d(200) }));
    }
    // 5 auto listings: too few to publish as a sector row.
    for (let i = 0; i < 5; i++) rows.push(row({ category: "Auto & Automotive", region: "US-GA", asking: 300_000, sde: 100_000, revenue: null }));
    // Data errors: a 12-dollar asking price against real SDE, and an SDE of 1 (a 1,000,000x multiple).
    rows.push(row({ category: null, asking: 12, sde: 300_000, revenue: null }));
    rows.push(row({ category: null, asking: 1_000_000, sde: 1, revenue: null }));
    // No asking price at all: counted as a listing, in no price table.
    rows.push(row({ category: null, asking: null, sde: null, revenue: null }));
    return rows;
  }

  it("reports counts, medians, quartiles, multiples and disclosure share per window", () => {
    const s = computeStats(fixture(), { now: NOW });
    expect(s.n_listings).toBe(44);
    expect(s.sources).toEqual([{ key: "site-a", n: 44 }]);
    const all = s.windows.all_time;
    expect(all.overall.n).toBe(44);
    // The 12-dollar "asking price" is a data error and is dropped before any price table.
    expect(all.overall.n_with_asking).toBe(42);
    expect(s.n_asking_data_errors).toBe(1);
    // Asking/SDE: 20 at 3.0x, 16 at 4.0x, 5 at 3.0x; the SDE=1 row is trimmed → 41 kept, median 3.0.
    expect(all.overall.sde_multiple!.n).toBe(41);
    expect(all.overall.sde_multiple!.median).toBe(3);
    expect(all.overall.sde_multiple!.trimmed).toBe(1);
    expect(all.overall.revenue_multiple!.median).toBe(1);
    expect(all.overall.revenue_multiple!.n).toBe(20);
    expect(all.overall.sde_disclosed_share).toBeCloseTo(43 / 44, 3);

    const t90 = s.windows.trailing_90;
    expect(t90.overall.n).toBe(28); // 20 food + 5 auto + 3 odd rows; the 16 healthcare are 200 days old
    expect(t90.by_sector.map((r) => r.key)).toEqual(["food_beverage"]); // auto has 5, other has 3: suppressed
    expect(t90.by_sector[0].n).toBe(20);
    expect(t90.by_sector[0].asking!.median).toBe(975_000);
    expect(t90.by_sector[0].asking!.q1).toBe(737_500);
    expect(t90.by_sector[0].asking!.q3).toBe(1_212_500);
  });

  it("suppresses every cell with fewer than 15 listings, including a multiple inside a published row", () => {
    const all = computeStats(fixture(), { now: NOW }).windows.all_time;
    const health = all.by_sector.find((r) => r.key === "healthcare")!;
    expect(health.n).toBe(16);
    expect(health.sde_multiple!.median).toBe(4);
    expect(health.revenue_multiple).toBeNull(); // no healthcare listing discloses revenue
    expect(all.by_sector.find((r) => r.key === "auto")).toBeUndefined();
    expect(all.by_state.map((r) => r.key)).toEqual(["US-FL", "US-TX"]);
    for (const b of all.by_band) expect(b.n).toBeGreaterThanOrEqual(15);
    expect(all.by_band.map((r) => r.key)).toContain("2m_5m");
  });

  it("names the window dates, the method and the trimming bounds in the output", () => {
    const s = computeStats(fixture(), { now: NOW });
    expect(s.as_of).toBe(NOW.toISOString());
    expect(s.window.trailing_90.to).toBe("2026-03-15");
    expect(s.window.trailing_90.from).toBe(iso(d(90)));
    expect(s.window.all_time.from).toBe(iso(d(200)));
    expect(s.method.min_cell).toBe(15);
    expect(s.method.sde_multiple_bounds).toEqual([0.5, 15]);
    expect(s.method.dedupe_rule).toMatch(/1%/);
  });

  it("never puts a single listing's title in the output", () => {
    const rows = fixture();
    rows[0].title = "Unmistakable Sample Title 12345";
    expect(JSON.stringify(computeStats(rows, { now: NOW }))).not.toContain("Unmistakable");
  });
});

describe("tradeOf", () => {
  it("classifies by title and description words, first trade in priority order wins", () => {
    expect(tradeOf("Sample HVAC Company", null)).toBe("hvac");
    expect(tradeOf("Established Plumbing & Drain Business", "")).toBe("plumbing");
    expect(tradeOf("Residential Pool Service Route", "Also does some landscaping")).toBe("pool"); // pool outranks landscaping
    expect(tradeOf("Septic and Plumbing Contractor", null)).toBe("septic");
    expect(tradeOf("Fire & Security Integrator", null)).toBe("fire-life-safety");
    expect(tradeOf("Profitable Business For Sale", "A managed services provider (MSP) with 40 clients.")).toBe("msp");
    expect(tradeOf("Dental Practice, Three Operatories", null)).toBe("medical");
    expect(tradeOf("Independent Insurance Agency", null)).toBe("insurance");
    expect(tradeOf("Hotel in Budapest", null)).toBeNull(); // word start: not "pest"
    expect(tradeOf("Italian Restaurant", "Great pizza")).toBeNull();
  });
  it("every trade has a unique key, a label and at least one word", () => {
    for (const [key, label, words] of TRADES) {
      expect(key).toMatch(/^[a-z-]+$/);
      expect(label).toBeTruthy();
      expect(words.length).toBeGreaterThan(0);
    }
    expect(new Set(TRADES.map((t) => t[0])).size).toBe(TRADES.length);
  });
});

describe("by_trade", () => {
  it("lists every trade with its n, and publishes cells only from 15 listings", () => {
    const rows: StatsRow[] = [];
    for (let i = 0; i < 16; i++) rows.push(row({ title: `HVAC Company ${i}`, asking: 1_000_000 + i * 10_000, sde: 250_000 }));
    for (let i = 0; i < 3; i++) rows.push(row({ title: `Roofing Contractor ${i}`, asking: 800_000 }));
    rows.push(row({ title: "Bakery", asking: 400_000 }));
    const t = computeStats(rows, { now: NOW }).windows.all_time.by_trade;
    expect(t.length).toBe(TRADES.length);
    const hvac = t.find((r) => r.key === "hvac")!;
    expect(hvac.n).toBe(16);
    if ("suppressed" in hvac) throw new Error("hvac row came back suppressed");
    expect(hvac.sde_multiple!.median).toBeCloseTo(4.3, 1);
    expect(t.find((r) => r.key === "roofing")).toEqual({ key: "roofing", label: "Roofing", n: 3, suppressed: true });
    expect(t.find((r) => r.key === "pool")!.n).toBe(0);
    expect(t[0].key).toBe("hvac"); // sorted by n
  });
});

describe("askingMultiples — friendly listings and CSV rows", () => {
  const friendly = (n: number, over: Record<string, unknown> = {}) =>
    Array.from({ length: n }, (_, i) => ({
      title: `Sample HVAC Co ${i}`, category: "Building & Construction > HVAC", country: "US", state: "FL", currency: "USD",
      askingPrice: 900_000 + i * 10_000, sde: 300_000, revenue: 1_500_000, firstSeen: "2026-01-10", ...over,
    }));

  it("with too few listings it publishes counts and nothing else", () => {
    const s = askingMultiples(friendly(10), { asOf: "2026-01-31" });
    expect(s.n_listings).toBe(10);
    expect(s.windows.all_time.overall.asking).toBeNull();
    expect(s.windows.all_time.overall.sde_multiple).toBeNull();
    expect(s.windows.all_time.by_sector).toEqual([]);
  });

  it("from 15 listings it publishes the cell", () => {
    const s = askingMultiples(friendly(15), { asOf: "2026-01-31" });
    expect(s.windows.all_time.overall.asking!.median).toBe(970_000);
    expect(s.windows.all_time.by_state[0]).toMatchObject({ key: "US-FL", label: "FL", n: 15 });
    expect(s.as_of).toBe("2026-01-31T00:00:00.000Z");
  });

  it("null, 0, blank and 'on request' are not amounts — they never pull a median down", () => {
    const rows = [
      ...friendly(15),
      ...friendly(5, { title: "Other Co", sde: null, askingPrice: null }),
      ...friendly(1, { title: "Zero Co", sde: 0, askingPrice: 0, revenue: 0 }),
      ...friendly(1, { title: "Blank Co", sde: "", askingPrice: "on request", revenue: "N/A" }),
    ];
    const s = askingMultiples(rows, { asOf: "2026-01-31" });
    const o = s.windows.all_time.overall;
    expect(o.n_with_asking).toBe(15);
    expect(o.asking!.median).toBe(970_000);
    expect(o.sde_multiple!.n).toBe(15);
    expect(o.sde_disclosed_share).toBeCloseTo(15 / 18, 3);
  });

  it("counts one currency per run; other currencies are not converted", () => {
    const s = askingMultiples([...friendly(15), ...friendly(3, { title: "UK Co", currency: "GBP" })], { asOf: "2026-01-31" });
    expect(s.n_other_currency).toBe(3);
    expect(s.windows.all_time.overall.n_with_asking).toBe(15);
  });

  it("reads CSV rows, where a blank cell is unknown and not zero", () => {
    const csv = [
      "title,category,country,state,askingPrice,sde,revenue,firstSeen",
      ...Array.from({ length: 15 }, (_, i) => `"Sample Plumbing Co, No. ${i}",Building & Construction > Plumbing,US,GA,"$${800 + i * 10},000",250000,,2026-01-05`),
      "Sample Blank Co,Building & Construction > Plumbing,US,GA,,,,2026-01-05",
    ].join("\n");
    const rows = parseCsv(csv);
    expect(rows).toHaveLength(16);
    expect(rows[0].title).toBe("Sample Plumbing Co, No. 0");
    expect(rows[0].revenue).toBeNull();
    expect(rows[15].askingPrice).toBeNull();
    const s = askingMultiples(rows, { asOf: "2026-01-31" });
    const o = s.windows.all_time.overall;
    expect(o.n).toBe(16);
    expect(o.n_with_asking).toBe(15);
    expect(o.asking!.median).toBe(870_000);
    expect(o.revenue_multiple).toBeNull();
    expect(o.sde_multiple!.n).toBe(15);
  });

  it("listings without a date count in all_time only", () => {
    const s = askingMultiples(friendly(15, { firstSeen: undefined }), { asOf: "2026-01-31" });
    expect(s.n_without_date).toBe(15);
    expect(s.windows.all_time.overall.n).toBe(15);
    expect(s.windows.trailing_90.overall.n).toBe(0);
    expect(s.window.all_time.from).toBeNull();
  });
});
