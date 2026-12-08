#!/usr/bin/env node
/**
 * open-deal-kit CLI.
 *
 *   open-deal-kit score listing.json buybox.json
 *   open-deal-kit analyze deal.json
 *   open-deal-kit loi deal.json --buyer "Your Name"
 *   open-deal-kit stats listings.json        (or listings.csv)
 *
 * Add --json to any command for machine-readable output.
 */

import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { ZodError } from "zod";
import { analyzeDeal } from "./analysis/analyze.js";
import { draftLoi } from "./analysis/loi.js";
import { formatAnalysis, formatLoi, formatScore, formatStats } from "./format.js";
import { scoreListing } from "./scoring/index.js";
import { askingMultiples } from "./stats/askingMultiples.js";
import { parseCsv } from "./stats/csv.js";

const USAGE = `open-deal-kit — deal analysis for buying a small business

Usage:
  open-deal-kit score <listing.json> <buybox.json> [--config <config.json>] [--json]
      Score a listing (or an array of listings) against a buy box.

  open-deal-kit analyze <deal.json> [--json]
      Debt coverage (DSCR), cash to close, add-back band, scenarios.

  open-deal-kit loi <deal.json> --buyer "Name" [--seller "Name"] [--date YYYY-MM-DD] [--json]
      Draft a non-binding letter of intent from the deal's numbers.

  open-deal-kit stats <listings.json|listings.csv> [--as-of YYYY-MM-DD] [--currency USD] [--json]
      Median asking prices and multiples. Cells under 15 listings are not shown.

  open-deal-kit --help | --version

Not financial or legal advice.`;

class UsageError extends Error {}

function parseArgs(argv: string[]): { positional: string[]; flags: Record<string, string | true> } {
  const positional: string[] = [];
  const flags: Record<string, string | true> = {};
  const BOOLEAN = new Set(["json", "help", "version"]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h") flags.help = true;
    else if (a === "-v") flags.version = true;
    else if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = eq === -1 ? a.slice(2) : a.slice(2, eq);
      if (eq !== -1) flags[name] = a.slice(eq + 1);
      else if (BOOLEAN.has(name)) flags[name] = true;
      else {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith("--")) throw new UsageError(`--${name} needs a value`);
        flags[name] = next;
        i++;
      }
    } else positional.push(a);
  }
  return { positional, flags };
}

function readJson(path: string): unknown {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new UsageError(`Cannot read ${path}`);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new UsageError(`${path} is not valid JSON: ${(e as Error).message}`);
  }
}

function readListings(path: string): unknown[] {
  if (extname(path).toLowerCase() === ".csv") {
    try {
      return parseCsv(readFileSync(path, "utf8"));
    } catch {
      throw new UsageError(`Cannot read ${path}`);
    }
  }
  const data = readJson(path);
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object" && Array.isArray((data as { listings?: unknown }).listings)) {
    return (data as { listings: unknown[] }).listings;
  }
  throw new UsageError(`${path} must hold an array of listings (or { "listings": [...] })`);
}

const flagString = (v: string | true | undefined): string | undefined => (typeof v === "string" ? v : undefined);
const print = (s: string) => process.stdout.write(s + "\n");

function main(argv: string[]): number {
  const { positional, flags } = parseArgs(argv);
  const json = flags.json === true;
  const [command, ...rest] = positional;

  if (flags.version) {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    print(pkg.version);
    return 0;
  }
  if (flags.help || !command) {
    print(USAGE);
    return command || flags.help ? 0 : 2;
  }

  switch (command) {
    case "score": {
      if (rest.length < 2) throw new UsageError("score needs two files: <listing.json> <buybox.json>");
      const listings = readJson(rest[0]);
      const buyBox = readJson(rest[1]);
      const config = flagString(flags.config) ? readJson(flagString(flags.config)!) : undefined;
      const many = Array.isArray(listings);
      const results = (many ? (listings as unknown[]) : [listings]).map((l) => ({
        title: (l as { title?: string })?.title ?? "(untitled)",
        ...scoreListing(l, buyBox, config),
      }));
      if (json) print(JSON.stringify(many ? results : results[0], null, 2));
      else print(results.map((r) => formatScore(r, r.title)).join("\n\n" + "-".repeat(60) + "\n\n"));
      return 0;
    }
    case "analyze": {
      if (rest.length < 1) throw new UsageError("analyze needs a file: <deal.json>");
      const analysis = analyzeDeal(readJson(rest[0]));
      print(json ? JSON.stringify(analysis, null, 2) : formatAnalysis(analysis));
      return 0;
    }
    case "loi": {
      if (rest.length < 1) throw new UsageError("loi needs a file: <deal.json>");
      const buyer = flagString(flags.buyer);
      if (!buyer) throw new UsageError('loi needs --buyer "Your Name"');
      const draft = draftLoi(readJson(rest[0]) as never, {
        buyerName: buyer,
        sellerName: flagString(flags.seller),
        today: flagString(flags.date) ?? new Date().toISOString().slice(0, 10),
      });
      if (json) {
        const { analysis: _analysis, ...out } = draft;
        print(JSON.stringify(out, null, 2));
      } else print(formatLoi(draft));
      return 0;
    }
    case "stats": {
      if (rest.length < 1) throw new UsageError("stats needs a file: <listings.json> or <listings.csv>");
      const stats = askingMultiples(readListings(rest[0]), {
        asOf: flagString(flags["as-of"]),
        currency: flagString(flags.currency),
      });
      print(json ? JSON.stringify(stats, null, 2) : formatStats(stats));
      return 0;
    }
    default:
      throw new UsageError(`Unknown command "${command}"`);
  }
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  if (e instanceof UsageError) {
    process.stderr.write(`${e.message}\n\n${USAGE}\n`);
    process.exitCode = 2;
  } else if (e instanceof ZodError) {
    process.stderr.write("The input file does not have the expected shape:\n");
    for (const issue of e.issues) {
      process.stderr.write(`  - ${issue.path.join(".") || "(root)"}: ${issue.message}\n`);
    }
    process.exitCode = 1;
  } else {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 1;
  }
}
