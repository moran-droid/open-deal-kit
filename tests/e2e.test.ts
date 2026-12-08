import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/*
 * End to end: build the package, then drive the real CLI and the real MCP
 * server as a user or an agent would.
 */

const root = fileURLToPath(new URL("..", import.meta.url));
const node = process.execPath;
const cli = (args: string[]) => spawnSync(node, ["dist/cli.js", ...args], { cwd: root, encoding: "utf8" });

beforeAll(() => {
  execFileSync(node, ["node_modules/typescript/bin/tsc", "-p", "tsconfig.build.json"], { cwd: root, stdio: "pipe" });
}, 120_000);

describe("CLI", () => {
  const manifest = JSON.parse(readFileSync(new URL("../examples/expected/manifest.json", import.meta.url), "utf8")) as [string, string[]][];

  it.each(manifest)("examples/expected/%s matches what the CLI prints", (file, args) => {
    const r = cli(args);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(readFileSync(new URL(`../examples/expected/${file}`, import.meta.url), "utf8"));
  });

  it("a deal with no SDE prints UNKNOWN — never NO GO, never $0", () => {
    const r = cli(["analyze", "examples/deal-missing-sde.json"]);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/Verdict:\s+UNKNOWN/);
    expect(r.stdout).toMatch(/SDE:\s+unknown/);
    expect(r.stdout).not.toMatch(/NO GO/);
    expect(r.stdout).not.toMatch(/\$0\b/);
    const j = JSON.parse(cli(["analyze", "examples/deal-missing-sde.json", "--json"]).stdout);
    expect(j.sde).toBeNull();
    expect(j.dscr).toBeNull();
    expect(j.verdict).toBe("unknown");
  });

  it("scores an array of listings and keeps the undisclosed one out of 'rejected'", () => {
    const j = JSON.parse(cli(["score", "examples/listings.json", "examples/buybox.json", "--json"]).stdout);
    expect(j.map((r: { status: string }) => r.status)).toEqual(["qualified", "needs_review", "rejected"]);
  });

  it("the CSV and the JSON sample give the same statistics", () => {
    const a = cli(["stats", "examples/market-listings.json", "--as-of", "2026-01-31", "--json"]).stdout;
    const b = cli(["stats", "examples/market-listings.csv", "--as-of", "2026-01-31", "--json"]).stdout;
    expect(b).toBe(a);
  });

  it("explains a bad input file and exits non-zero", () => {
    const r = cli(["score", "examples/deal.json", "examples/buybox.json"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/expected shape/);
    expect(cli(["nonsense"]).status).toBe(2);
    expect(cli(["score"]).status).toBe(2);
    expect(cli(["--help"]).stdout).toMatch(/Usage:/);
  });
});

describe("MCP server (stdio)", () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ name: "open-deal-kit-test", version: "0.0.0" });
    await client.connect(new StdioClientTransport({ command: node, args: ["dist/mcp.js"], cwd: root, stderr: "pipe" }));
  }, 30_000);
  afterAll(async () => {
    await client?.close();
  });

  const text = (r: unknown) => ((r as { content: { text: string }[] }).content ?? []).map((c) => c.text).join("\n");
  const read = (p: string) => JSON.parse(readFileSync(new URL(`../examples/${p}`, import.meta.url), "utf8"));

  it("lists the four tools, each with a description and an input schema", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["analyze_deal", "asking_multiples", "draft_loi", "score_listing"]);
    for (const t of tools) {
      expect(t.description!.length).toBeGreaterThan(40);
      expect(t.inputSchema.type).toBe("object");
    }
  });

  it("score_listing scores the example", async () => {
    const r = await client.callTool({ name: "score_listing", arguments: { listing: read("listing-hvac.json"), buy_box: read("buybox.json") } });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toMatch(/QUALIFIED/);
  });

  it("analyze_deal says UNKNOWN for a deal with no SDE", async () => {
    const r = await client.callTool({ name: "analyze_deal", arguments: { deal: read("deal-missing-sde.json") } });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toMatch(/UNKNOWN/);
    expect(text(r)).not.toMatch(/NO GO/);
  });

  it("draft_loi drafts the letter", async () => {
    const r = await client.callTool({ name: "draft_loi", arguments: { deal: read("deal.json"), buyer_name: "Alex Sample", date: "2026-01-15" } });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toMatch(/Letter of Intent for the Acquisition of Sample HVAC Co/);
  });

  it("asking_multiples aggregates the sample", async () => {
    const r = await client.callTool({ name: "asking_multiples", arguments: { listings: read("market-listings.json"), as_of: "2026-01-31" } });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toMatch(/66 listings/);
  });

  it("a bad input comes back as a tool error, not a crash", async () => {
    const r = await client.callTool({ name: "analyze_deal", arguments: { deal: { askingPrice: 1_000_000, sde: 300_000, terms: { sbaPct: 0.9 } } } });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/110% of the price/);
  });
});
