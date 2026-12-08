#!/usr/bin/env node
/**
 * open-deal-kit MCP server (stdio).
 *
 * Tools: score_listing, analyze_deal, draft_loi, asking_multiples.
 * Everything is local arithmetic: no network calls, no files written.
 * Only protocol messages go to stdout; anything else goes to stderr.
 */

import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z, ZodError } from "zod";
import { analyzeDeal, DealInputSchema, RISK_KEYS } from "./analysis/analyze.js";
import { draftLoi } from "./analysis/loi.js";
import { formatAnalysis, formatLoi, formatScore, formatStats } from "./format.js";
import { BuyBoxInputSchema, ListingInputSchema } from "./input.js";
import { scoreListing } from "./scoring/index.js";
import { askingMultiples } from "./stats/askingMultiples.js";
import { CANONICAL_SECTORS } from "./taxonomy.js";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

/** A readable summary first, then the full result as JSON. */
function ok(summary: string, data: unknown): ToolResult {
  return {
    content: [
      { type: "text", text: summary },
      { type: "text", text: JSON.stringify(data, null, 2) },
    ],
  };
}

function fail(e: unknown): ToolResult {
  const text =
    e instanceof ZodError
      ? "Input does not have the expected shape:\n" +
        e.issues.map((i) => `- ${i.path.join(".") || "(root)"}: ${i.message}`).join("\n")
      : e instanceof Error
        ? e.message
        : String(e);
  return { content: [{ type: "text", text }], isError: true };
}

const server = new McpServer({ name: "open-deal-kit", version: pkg.version });

server.registerTool(
  "score_listing",
  {
    title: "Score a listing against a buy box",
    description:
      "Score one business-for-sale listing against a buyer's buy box. Returns a 0-100 score, coverage (how much of the buy box could be checked), a status (qualified / needs_review / scored / rejected), plain-English reasons and the list of unknowns. " +
      "A number the listing does not disclose is UNKNOWN, never zero: pass null (or leave the field out) instead of 0. Amounts are whole dollars or text such as \"$1.2M\" or \"on request\". " +
      `Buy box sectors must be canonical slugs: ${CANONICAL_SECTORS.join(", ")}. Use keywords for a narrower thesis.`,
    inputSchema: {
      listing: ListingInputSchema.describe("The listing: title, description, category, country, state, currency, askingPrice, revenue, sde."),
      buy_box: BuyBoxInputSchema.describe("The buy box: countries, states, sectors, keywords, currency, and price / revenue / sde ranges in dollars."),
      config: z.unknown().optional().describe("Optional scoring config (rule weights, knockouts, thresholds). Leave out for the default."),
    },
    annotations: { readOnlyHint: true },
  },
  async ({ listing, buy_box, config }) => {
    try {
      const result = scoreListing(listing, buy_box, config ?? undefined);
      return ok(formatScore(result, listing.title), result);
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "analyze_deal",
  {
    title: "Analyze a deal's debt coverage",
    description:
      "Run the financing model on one deal: DSCR (SDE divided by annual debt service), loan and seller-note payments, cash to close, cash flow after debt, the highest price the earnings support, an optional add-back band (conservative / base / optimistic) and optional scenarios. " +
      "Default structure is SBA-style 80% loan / 10% seller note / 10% buyer equity; override with `terms`. A missing price or SDE gives verdict \"unknown\", not \"no_go\": pass null, never 0. Not financial advice.",
    inputSchema: { deal: DealInputSchema.describe("The deal in whole dollars: name, askingPrice, offerPrice, sde, baseEarnings, addBacks, terms, scenarios.") },
    annotations: { readOnlyHint: true },
  },
  async ({ deal }) => {
    try {
      const analysis = analyzeDeal(deal);
      return ok(formatAnalysis(analysis), analysis);
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "draft_loi",
  {
    title: "Draft a letter of intent",
    description:
      "Draft a non-binding letter of intent (11 numbered sections, markdown) from a deal's numbers. Each named risk is matched to a standard protective term (escrow, retention agreement, earnings verification…) while the price stays where the analysis put it. " +
      `Risks: ${RISK_KEYS.join(", ")}. The letter is from the buyer personally. It is a template for the buyer and their lawyer, not legal advice. Needs a price.`,
    inputSchema: {
      deal: DealInputSchema.describe("The same deal object analyze_deal takes. Optional: sector, location, state, seller, risks."),
      buyer_name: z.string().min(1).describe("The buyer's own name, as it should appear in the letter."),
      seller_name: z.string().optional().describe("The seller's name, if known."),
      date: z.string().optional().describe("Date of the letter, YYYY-MM-DD. Default: today."),
    },
    annotations: { readOnlyHint: true },
  },
  async ({ deal, buyer_name, seller_name, date }) => {
    try {
      const draft = draftLoi(deal, {
        buyerName: buyer_name,
        sellerName: seller_name,
        today: date ?? new Date().toISOString().slice(0, 10),
      });
      const { analysis: _analysis, markdown: _markdown, ...rest } = draft;
      return ok(formatLoi(draft), rest);
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "asking_multiples",
  {
    title: "Asking-price statistics across listings",
    description:
      "Aggregate a list of listings into median asking prices, quartiles and asking multiples (asking / SDE, asking / revenue), overall and by sector, state, price band and trade. " +
      "Any cell with fewer than 15 listings is not published, cross-listings are counted once, and impossible multiples are trimmed. These are asking prices, not sale prices.",
    inputSchema: {
      listings: z
        .array(z.record(z.string(), z.unknown()))
        .describe("Listings: title, description, category, country, state, currency, askingPrice, sde, revenue, source, firstSeen. Undisclosed amounts are null, never 0."),
      as_of: z.string().optional().describe("The report date, YYYY-MM-DD. Default: today."),
      currency: z.string().length(3).optional().describe("The one currency to count. Default USD."),
    },
    annotations: { readOnlyHint: true },
  },
  async ({ listings, as_of, currency }) => {
    try {
      const stats = askingMultiples(listings, { asOf: as_of, currency });
      return ok(formatStats(stats), stats);
    } catch (e) {
      return fail(e);
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
process.stderr.write(`open-deal-kit MCP server ${pkg.version} running on stdio\n`);
