/**
 * analysis/loi.ts — a plain Letter of Intent draft, built from the numbers.
 *
 * This is a deterministic template, not an AI call. Its one idea: protection
 * comes from TERMS, not from a low price. Each risk you name is matched to a
 * standard, seller-reasonable protective term, and the price stays where the
 * analysis put it. A seller should read the terms and think "that's fair".
 *
 * The letter is from the buyer personally. No adviser or backing firm is
 * named anywhere in it.
 *
 * It is a starting draft for you and your lawyer, not legal advice.
 */

import { analyzeDeal, type DealAnalysis, type DealInput, type RiskKey } from "./analyze.js";

export const LOI_SECTIONS = [
  "Header",
  "Preamble",
  "Purchase Price and Payment Terms",
  "Risk Mitigation & Operational Contingencies",
  "Assets Included",
  "Due Diligence and Closing Conditions",
  "Closing Timeline",
  "Governing Law",
  "Confidentiality",
  "Non-Binding Effect",
  "Costs",
  "Next Steps",
  "Signatures",
] as const;

/** Each named risk → the matching protective term. */
export const RISK_TERMS: Record<RiskKey, { title: string; risk: string; term: string }> = {
  owner_license: {
    title: "License transfer",
    risk: "A license the business depends on is held by the owner personally.",
    term: "An agreed part of the purchase price is held in escrow at closing and released to the Seller once the license is transferred to, or re-issued for, the Buyer.",
  },
  key_person: {
    title: "Key employee retention",
    risk: "One or more key employees are central to operations and customer relationships.",
    term: "A signed retention or employment agreement with each key employee, on terms acceptable to the Buyer, is a condition of closing.",
  },
  owner_dependent: {
    title: "Owner-dependent operations",
    risk: "The owner is personally involved in day-to-day operations and customer relationships.",
    term: "The transition period in the Seller Transition item below is extended as the parties agree, with introductions to every major customer and supplier completed before the Seller steps back.",
  },
  customer_concentration: {
    title: "Customer concentration",
    risk: "A small number of customers, or one unusually strong recent period, account for a large share of revenue.",
    term: "Revenue is verified at the customer level during due diligence, including the status of the largest accounts and any contracts in place.",
  },
  aggressive_add_backs: {
    title: "Earnings verification",
    risk: "The stated earnings rely on add-backs that have not yet been verified.",
    term: "The Seller's financial statements, tax returns and add-back schedule are verified during due diligence (a quality-of-earnings review), and the purchase price is subject to a customary net-working-capital true-up at closing.",
  },
  contractor_exposure: {
    title: "Worker classification",
    risk: "Part of the workforce is engaged as independent contractors.",
    term: "Worker classification is reviewed during due diligence, and the Seller indemnifies the Buyer for pre-closing classification liabilities, secured by the escrow.",
  },
  lease: {
    title: "Premises lease",
    risk: "The business operates from leased premises and the remaining term or renewal right is uncertain.",
    term: "The landlord's written consent to assignment, and a lease term (including renewal options) acceptable to the Buyer, is a condition of closing.",
  },
};

export interface LoiOptions {
  /** The buyer signs in their own name only. */
  buyerName: string;
  /** ISO date, e.g. "2026-01-15". Passed in (not read from the clock) so the output is reproducible. */
  today: string;
  sellerName?: string | null;
  /** Defaults to the deal's name. */
  businessName?: string;
  /** Overrides the deal's `risks`. */
  risks?: RiskKey[];
  /** State or jurisdiction for the Governing Law section. Defaults to the deal's `state`. */
  governingLaw?: string;
  exclusivityDays?: number;
  transitionDays?: number;
  nonCompeteYears?: number;
  confidentialityYears?: number;
}

export interface LoiSection {
  title: string;
  body_md: string;
}

export interface LoiDraft {
  sections: LoiSection[];
  /** The whole letter as one markdown document. */
  markdown: string;
  /** Things left for a person to fill in or confirm. */
  open_items: string[];
  disclaimer: string;
  analysis: DealAnalysis;
}

const DISCLAIMER =
  "Draft for discussion only. This is a template built from your numbers, not legal or financial advice. Have a lawyer review it before you send it.";

function money(amount: number, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);
}

function longDate(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new Error(`today must be an ISO date like 2026-01-15, got "${iso}"`);
  return d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
const letter = (i: number) => String.fromCharCode(65 + i);

/**
 * Draft a non-binding Letter of Intent from a deal and its analysis.
 *
 * Throws when there is no price: an offer needs a number, and inventing one
 * is exactly what this kit does not do.
 */
export function draftLoi(deal: DealInput, opts: LoiOptions): LoiDraft {
  if (!opts.buyerName?.trim()) throw new Error("draftLoi needs buyerName.");
  const a = analyzeDeal(deal);
  if (a.price === null) {
    throw new Error("draftLoi needs a price (askingPrice or offerPrice). An offer cannot be drafted around an unknown price.");
  }

  const cur = a.currency;
  const business = opts.businessName ?? a.name;
  const buyer = opts.buyerName.trim();
  const seller = (opts.sellerName ?? deal.seller ?? "")?.trim() || null;
  const law = opts.governingLaw ?? deal.state ?? null;
  const exclusivity = opts.exclusivityDays ?? 60;
  const transition = opts.transitionDays ?? 90;
  const nonCompete = opts.nonCompeteYears ?? 5;
  const confidentiality = opts.confidentialityYears ?? 2;
  const date = longDate(opts.today);
  const open: string[] = [];

  if (!seller) open.push("Seller's name is unknown: the letter says \"the Seller\" and the signature name is blank.");
  if (!law) open.push("Governing law: the state or jurisdiction was not given.");

  // Risks: the caller's list, plus earnings verification whenever an add-back
  // was judged anything short of a clear yes.
  const risks: RiskKey[] = [...(opts.risks ?? deal.risks ?? [])];
  if ((deal.addBacks ?? []).some((x) => x.verdict !== "yes") && !risks.includes("aggressive_add_backs")) {
    risks.push("aggressive_add_backs");
  }
  const uniqueRisks = [...new Set(risks)];

  const f = a.financing;
  const t = a.terms;

  // ---- 1. price and payment ------------------------------------------------
  const priceLines = [
    `The total purchase price is **${money(a.price, cur)}**, payable as follows:`,
    "",
    `- **Bank / SBA loan:** ${money(f.loan.principal, cur)} (${pct(t.sbaPct)} of the price), assumed at ${pct(t.sbaAnnualRate)} over ${t.sbaYears} years.`,
    `- **Seller note:** ${money(f.sellerNote.principal, cur)} (${pct(t.sellerNotePct)}), at ${pct(t.sellerAnnualRate)} over ${t.sellerYears} years.`,
    `- **Buyer equity:** ${money(f.buyerEquity, cur)} (${pct(t.buyerEquityPct)}), paid in cash at closing.`,
    "",
  ];
  if (a.sde !== null && a.multiple !== null) {
    priceLines.push(
      `The price is based on seller's discretionary earnings (SDE) of ${money(a.sde, cur)}` +
        `${a.sdeSource === "adjusted" ? " after the add-backs the Buyer expects a lender to allow" : " as stated by the Seller"}, a multiple of ${a.multiple.toFixed(2)}x.`,
    );
  } else {
    priceLines.push("The Seller's earnings have not yet been disclosed in a form the Buyer can rely on; the price is subject to verification of earnings in due diligence.");
    open.push("SDE is unknown: the earnings basis and the multiple are not stated in Section 1.");
  }
  if (a.dscr !== null) {
    priceLines.push(
      `On these terms, annual debt service is ${money(f.annualDebtService, cur)} and the debt service coverage ratio (DSCR) is ${a.dscr.toFixed(2)}x.`,
    );
  } else {
    priceLines.push("Debt service coverage will be confirmed once earnings are verified; see the financing condition in Section 4.");
  }
  priceLines.push("", "The transaction is structured as a purchase of substantially all the assets of the business, unless the parties agree otherwise.");

  // ---- 2. risk mitigation -----------------------------------------------------
  const items: { title: string; body: string }[] = uniqueRisks.map((k) => ({
    title: RISK_TERMS[k].title,
    body: `${RISK_TERMS[k].risk} ${RISK_TERMS[k].term}`,
  }));
  items.push({
    title: "Seller transition",
    body: `The Seller remains available for a transition and training period of ${transition} days after closing, on a schedule the parties agree, so that customers, employees and suppliers experience a smooth handover.`,
  });
  items.push({
    title: "Non-compete and non-solicitation",
    body: `The Seller agrees not to compete with the business, or solicit its customers or employees, for ${nonCompete} years after closing within the business's market area.`,
  });
  const riskBody = [
    "These are standard, good-faith conditions meant to protect both parties and keep the price where it is.",
    ...items.map((it, i) => `**${letter(i)}) ${it.title}.** ${it.body}`),
  ].join("\n\n");
  if (uniqueRisks.length === 0) {
    open.push("No deal-specific risks were named: Section 2 holds only the transition and non-compete terms. Add the top risks from your analysis.");
  }

  // ---- 4. diligence -------------------------------------------------------------
  const diligence = [
    `- **Exclusivity.** For ${exclusivity} days from acceptance of this letter, the Seller will not solicit or negotiate any other offer for the business.`,
    `- **Financial verification.** The Buyer verifies revenue${a.sde !== null ? `, and SDE of ${money(a.sde, cur)},` : " and earnings"} against tax returns, bank statements and financial statements for the last three years.`,
    `- **Financing.** Closing is conditional on the Buyer obtaining the financing described in Section 1, with a debt service coverage ratio of at least ${t.goThreshold.toFixed(2)}x on verified earnings.`,
    "- **Working capital.** The business is delivered with a normal level of net working capital, with a customary true-up after closing.",
    "- **No material adverse change** in the business, its customers or its key employees between this letter and closing.",
  ].join("\n");

  const sections: LoiSection[] = [
    {
      title: "Header",
      body_md: [
        `# Letter of Intent for the Acquisition of ${business}`,
        [deal.sector, deal.location].filter(Boolean).join(" · "),
        `**To:** ${seller ?? "The Seller"}`,
        `**From:** ${buyer}`,
        `**Date:** ${date}`,
        "*Non-Binding — Subject to Definitive Agreement*",
      ].filter(Boolean).join("\n\n"),
    },
    {
      title: "Preamble",
      body_md: `${buyer} (the "Buyer") proposes to acquire substantially all of the assets of ${business} (the "Business") from ${seller ?? "its owner"} (the "Seller") on the terms below. This letter is non-binding except where Section 8 says otherwise.`,
    },
    { title: "Purchase Price and Payment Terms", body_md: priceLines.join("\n") },
    { title: "Risk Mitigation & Operational Contingencies", body_md: riskBody },
    {
      title: "Assets Included",
      body_md: [
        "**Included:** customer relationships and contracts, goodwill, the trade name and other intellectual property, phone numbers, the website and domain, online profiles and reviews, equipment, vehicles and inventory used in the Business.",
        "**Excluded:** cash, accounts receivable earned before closing, and the Seller's personal items.",
      ].join("\n\n"),
    },
    { title: "Due Diligence and Closing Conditions", body_md: diligence },
    {
      title: "Closing Timeline",
      body_md: [
        "- Letter of Intent signed → day 0",
        "- Due diligence records delivered → day 10",
        "- Due diligence complete → day 45",
        "- Lender commitment → day 60",
        "- Definitive agreement signed and closing → day 75 to 90",
      ].join("\n"),
    },
    {
      title: "Governing Law",
      body_md: `This letter is governed by the laws of ${law ?? "[state or jurisdiction of the Business]"}. This section is binding.`,
    },
    {
      title: "Confidentiality",
      body_md: `Each party keeps the existence and terms of this letter, and all information exchanged, confidential. This section is binding and survives for ${confidentiality} years.`,
    },
    {
      title: "Non-Binding Effect",
      body_md: "This letter is a statement of intent only and creates no obligation to complete the transaction, except for the exclusivity term in Section 4, Governing Law (Section 6), Confidentiality (Section 7) and Costs (Section 9), which are binding.",
    },
    { title: "Costs", body_md: "Each party pays its own legal, accounting and advisory costs, whether or not the transaction closes." },
    {
      title: "Next Steps",
      body_md: [
        "On acceptance of this letter:",
        "",
        "1. The Buyer sends a due diligence checklist and the parties begin formal due diligence.",
        "2. The Seller provides the listed financial, tax and operating records.",
        "3. Each party engages counsel to prepare the definitive purchase agreement.",
      ].join("\n"),
    },
    {
      title: "Signatures",
      body_md: [
        "**Agreed and Accepted:**",
        `**Buyer:** ${buyer}  \nSignature: ____________________  \nDate: ${date}`,
        `**Seller:** ${seller ?? "____________________"}  \nSignature: ____________________  \nDate: ____________________`,
      ].join("\n\n"),
    },
  ];

  // Header and Preamble print unnumbered; the other eleven print as 1–11.
  const markdown = sections
    .map((s, i) => (i === 0 ? s.body_md : i === 1 ? s.body_md : `## ${i - 1}. ${s.title}\n\n${s.body_md}`))
    .join("\n\n");

  return { sections, markdown, open_items: open, disclaimer: DISCLAIMER, analysis: a };
}
