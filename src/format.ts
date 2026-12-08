/**
 * format.ts — plain, readable text for the CLI and the MCP tools.
 * An unknown number prints as "unknown", never as 0.
 */

import type { DealAnalysis } from "./analysis/analyze.js";
import type { LoiDraft } from "./analysis/loi.js";
import type { ScoreListingResult } from "./scoring/index.js";
import type { AskingMultiplesResult, Cell, Tables } from "./stats/askingMultiples.js";

export function money(amount: number | null, currency = "USD"): string {
  if (amount === null) return "unknown";
  return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);
}

const x = (n: number | null) => (n === null ? "unknown" : `${n.toFixed(2)}x`);
const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;

const STATUS_TEXT: Record<string, string> = {
  qualified: "QUALIFIED — fits the buy box",
  needs_review: "NEEDS REVIEW — a key number is missing or odd; a person should look",
  scored: "SCORED — below the qualify bar",
  rejected: "REJECTED — fails a hard rule",
};

export function formatScore(r: ScoreListingResult, title?: string): string {
  const lines: string[] = [];
  if (title) lines.push(title);
  lines.push(`Status:   ${STATUS_TEXT[r.status] ?? r.status}`);
  lines.push(`Score:    ${r.score === null ? "not scored (nothing could be checked)" : `${r.score} / 100`}`);
  lines.push(`Coverage: ${Math.round(r.coverage * 100)}% of the buy box could be checked`);
  lines.push("", "Why:");
  for (const reason of r.reasons) lines.push(`  - ${reason}`);
  if (r.unknowns.length) {
    lines.push("", "Unknown (not counted as zero):");
    // One figure can be unknown to two rules; say it once.
    const seen = new Set<string>();
    for (const u of r.unknowns) {
      const line = `  - ${u.missingInput}: ${u.note}`;
      if (!seen.has(line)) lines.push(line);
      seen.add(line);
    }
  }
  if (r.warnings.length) {
    lines.push("", "Input warnings:");
    for (const w of r.warnings) lines.push(`  - ${w}`);
  }
  return lines.join("\n");
}

const VERDICT_TEXT: Record<string, string> = {
  go: "GO",
  no_go: "NO GO",
  borderline: "BORDERLINE — depends on judgement calls; a person decides",
  unknown: "UNKNOWN — a number is missing; this is not a 'no'",
};

export function formatAnalysis(a: DealAnalysis): string {
  const c = a.currency;
  const f = a.financing;
  const lines: string[] = [];
  lines.push(a.name);
  lines.push(`Verdict:  ${VERDICT_TEXT[a.verdict]}  (GO needs DSCR of ${a.goThreshold.toFixed(2)}x or more)`);
  lines.push("");
  const kv = (label: string, value: string) => lines.push(`${(label + ":").padEnd(22)}${value}`);
  kv("Price", `${money(a.price, c)}${a.priceSource ? ` (${a.priceSource})` : ""}`);
  kv("SDE", `${money(a.sde, c)}${a.sdeSource ? ` (${a.sdeSource})` : ""}`);
  kv("Multiple", x(a.multiple));
  kv("DSCR", x(a.dscr));
  kv("Annual debt service", a.price === null ? "unknown" : money(f.annualDebtService, c));
  kv("Cash flow after debt", money(a.cashFlowAfterDebt, c));
  kv("Cash to close", a.price === null ? "unknown" : money(f.cashToClose, c));
  if (a.price !== null) {
    lines.push("", "Financing:");
    lines.push(`  Bank / SBA loan   ${money(f.loan.principal, c)}  (${pct(a.terms.sbaPct)}, ${pct(f.loan.annualRate)}, ${f.loan.years} yrs)  ${money(f.loan.monthlyPayment, c)}/mo`);
    lines.push(`  Seller note       ${money(f.sellerNote.principal, c)}  (${pct(a.terms.sellerNotePct)}, ${pct(f.sellerNote.annualRate)}, ${f.sellerNote.years} yrs)  ${money(f.sellerNote.monthlyPayment, c)}/mo`);
    lines.push(`  Buyer equity      ${money(f.buyerEquity, c)}  (${pct(a.terms.buyerEquityPct)})`);
  }
  if (a.addBacks) {
    const b = a.addBacks;
    lines.push("", "Add-backs:");
    lines.push(`  Base earnings ${money(b.baseEarnings, c)} + allowed add-backs ${money(b.defensibleTotal, c)} = adjusted SDE ${money(b.adjustedSde, c)}`);
    if (b.statedSde !== null) lines.push(`  Seller's stated SDE: ${money(b.statedSde, c)}${b.disagreesWithStated ? "  (differs — ask why)" : ""}`);
    lines.push(`  DSCR band: ${x(b.band.conservative)} conservative · ${x(b.band.base)} base · ${x(b.band.optimistic)} optimistic`);
  }
  lines.push("", `Highest price these earnings support at ${a.goThreshold.toFixed(2)}x: ${a.maxPriceAtThreshold === null ? "unknown" : `about ${money(a.maxPriceAtThreshold, c)}`}`);
  if (a.scenarios.length) {
    lines.push("", "Scenarios:");
    for (const s of a.scenarios) {
      const decision = s.effectiveDecision === s.autoDecision ? VERDICT_TEXT[s.effectiveDecision].split(" —")[0] : `${VERDICT_TEXT[s.effectiveDecision].split(" —")[0]} (override)`;
      lines.push(`  ${s.name}: price ${money(s.price, c)} · DSCR ${x(s.dscr)} · cash flow after debt ${money(s.cashFlowAfterDebt, c)} · cash to close ${money(s.cashToClose, c)} · ${decision}`);
      if (s.decisionNote) lines.push(`    note: ${s.decisionNote}`);
    }
  }
  if (a.notes.length) {
    lines.push("", "Notes:");
    for (const n of a.notes) lines.push(`  - ${n}`);
  }
  return lines.join("\n");
}

function cellLine(label: string, cl: Cell, currency: string): string {
  const ask = cl.asking ? `median asking ${money(cl.asking.median, currency)} (${money(cl.asking.q1, currency)}–${money(cl.asking.q3, currency)})` : "asking: too few to publish";
  const sde = cl.sde_multiple ? `asking/SDE ${cl.sde_multiple.median.toFixed(2)}x (n ${cl.sde_multiple.n})` : "asking/SDE: too few";
  const rev = cl.revenue_multiple ? `asking/revenue ${cl.revenue_multiple.median.toFixed(2)}x (n ${cl.revenue_multiple.n})` : "asking/revenue: too few";
  return `  ${label.padEnd(24)} n ${String(cl.n).padStart(4)} · ${ask} · ${sde} · ${rev}`;
}

function formatTables(t: Tables, currency: string, minCell: number): string[] {
  const lines: string[] = [];
  lines.push(cellLine("All listings", t.overall, currency));
  if (t.overall.sde_disclosed_share !== null) lines.push(`  ${pct(t.overall.sde_disclosed_share)} of listings disclose SDE`);
  const group = (title: string, rows: { label: string }[]) => {
    if (!rows.length) return;
    lines.push("", `  ${title}`);
    for (const r of rows) lines.push(cellLine(r.label, r as unknown as Cell, currency));
  };
  group("By sector", t.by_sector);
  group("By state", t.by_state);
  group("By asking-price band", t.by_band);
  group("By trade", t.by_trade.filter((r) => !("suppressed" in r)));
  const small = t.by_trade.filter((r) => "suppressed" in r && r.n > 0);
  if (small.length) {
    lines.push("", `  Trades with fewer than ${minCell} listings (counts only): ${small.map((r) => `${r.label} ${r.n}`).join(", ")}`);
  }
  return lines;
}

export function formatStats(s: AskingMultiplesResult): string {
  const minCell = Number(s.method.min_cell);
  const lines: string[] = [];
  lines.push(`Asking prices and multiples — ${s.n_listings} listings (${s.currency}), as of ${s.as_of.slice(0, 10)}`);
  lines.push(`${s.n_listings_raw} supplied · cross-listings removed: ${s.n_cross_listings_removed} · asking-price data errors dropped: ${s.n_asking_data_errors}`);
  lines.push(`Any cell with fewer than ${minCell} listings is not shown. These are asking prices, not sale prices.`);
  lines.push("", `All time (${s.window.all_time.from ?? "no dates"} to ${s.window.all_time.to}):`);
  lines.push(...formatTables(s.windows.all_time, s.currency, minCell));
  if (s.windows.trailing_90.overall.n > 0) {
    lines.push("", `Last 90 days (${s.window.trailing_90.from} to ${s.window.trailing_90.to}):`);
    lines.push(...formatTables(s.windows.trailing_90, s.currency, minCell));
  }
  return lines.join("\n");
}

export function formatLoi(d: LoiDraft): string {
  const lines = [d.markdown, "", "---", d.disclaimer];
  if (d.open_items.length) {
    lines.push("", "Open items:");
    for (const o of d.open_items) lines.push(`  - ${o}`);
  }
  return lines.join("\n");
}
