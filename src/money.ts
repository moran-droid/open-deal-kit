/**
 * money.ts — money parsing and representation.
 *
 * The rules, in order of importance:
 *
 *  1. NEVER default a currency. An amount whose currency cannot be determined
 *     is a parse failure (`kind: 'unparseable'`), not USD.
 *  2. Money is integer minor units (cents). Never floats. Parsing shifts the
 *     decimal point with string arithmetic so `1.2M` is exactly 120_000_000
 *     minor units, not 120_000_000.00000001.
 *  3. Disclosure is first-class. "Price on request" is a disclosure state, not
 *     a missing number — those listings are often the good ones.
 */

export type CurrencyCode = string; // ISO 4217, always 3 upper-case letters

export type ParsedMoney =
  | { kind: "amount"; amountMinor: bigint; currency: CurrencyCode }
  | { kind: "range"; lowMinor: bigint; highMinor: bigint; currency: CurrencyCode }
  | { kind: "on_request" }
  | { kind: "not_disclosed" }
  | { kind: "unparseable"; reason: string };

/** Symbols that identify a currency unambiguously. */
const UNAMBIGUOUS_SYMBOLS: Record<string, CurrencyCode> = {
  "£": "GBP",
  "€": "EUR",
  "¥": "JPY",
  "₹": "INR",
};

/** Explicit currency prefixes/suffixes. Checked before bare symbols. */
const EXPLICIT_CODES: Record<string, CurrencyCode> = {
  usd: "USD",
  "us$": "USD",
  gbp: "GBP",
  eur: "EUR",
  cad: "CAD",
  "c$": "CAD",
  "ca$": "CAD",
  aud: "AUD",
  "a$": "AUD",
  nzd: "NZD",
};

/**
 * Phrases listings use instead of a number. Matched case-insensitively
 * against the whole trimmed value.
 */
const ON_REQUEST_RE =
  /^(price\s+)?(up)?on\s+request$|^contact(\s+(seller|broker|us|for\s+price))?$|^inquire$|^poa$|^p\.o\.a\.?$/i;
const NOT_DISCLOSED_RE = /^(not\s+disclosed|undisclosed|n\/?a|none|-|—|tbd)$/i;

const MULTIPLIERS: Record<string, number> = { k: 3, m: 6, b: 9 };

/**
 * Convert a plain decimal string ("1234", "1.2", "0.35") to minor units,
 * optionally shifted by extraZeros (for k/m/b suffixes). String arithmetic
 * only — no floats anywhere.
 *
 * Returns null when the string is not a plain decimal.
 */
export function decimalToMinor(decimal: string, extraZeros = 0): bigint | null {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(decimal);
  if (!m) return null;
  const whole = m[1];
  const frac = m[2] ?? "";
  // Total shift: 2 (cents) + extraZeros.
  const shift = 2 + extraZeros;
  if (frac.length > shift) {
    // More fractional digits than we can absorb — sub-cent precision. Truncate
    // deterministically only if the excess digits are zeros; else refuse.
    const excess = frac.slice(shift);
    if (/[^0]/.test(excess)) return null;
  }
  const digits = (whole + frac.padEnd(shift, "0").slice(0, shift)).replace(/^0+(?=\d)/, "");
  return BigInt(digits);
}

function detectCurrency(text: string): { currency?: CurrencyCode; ambiguousDollar: boolean } {
  const lower = text.toLowerCase();
  for (const [code, iso] of Object.entries(EXPLICIT_CODES)) {
    // Codes are matched as standalone words or prefixes like "US$1,000".
    if (lower.includes(code)) return { currency: iso, ambiguousDollar: false };
  }
  for (const [sym, iso] of Object.entries(UNAMBIGUOUS_SYMBOLS)) {
    if (text.includes(sym)) return { currency: iso, ambiguousDollar: false };
  }
  // A bare "$" is ambiguous (USD, CAD, AUD, …). It resolves only via hint.
  if (text.includes("$")) return { ambiguousDollar: true };
  return { ambiguousDollar: false };
}

function parseNumberPart(part: string): bigint | null {
  const cleaned = part.replace(/[,\s]/g, "");
  const m = /^(\d+(?:\.\d+)?)([kmb])?$/i.exec(cleaned);
  if (!m) return null;
  const mult = m[2] ? MULTIPLIERS[m[2].toLowerCase()] : 0;
  return decimalToMinor(m[1], mult);
}

export interface ParseMoneyOptions {
  /**
   * Currency implied by context the CALLER established (e.g. the listing's
   * own `currency` field). Used only to resolve an ambiguous "$" or a bare
   * number; an explicit symbol in the text wins. This is a determination,
   * not a default: derive it from evidence, never hard-code it.
   */
  currencyHint?: CurrencyCode;
}

/**
 * Parse a human-readable money string: "$1,200,000", "£350k", "US$1.2M",
 * "250,000 - 300,000 GBP", "Price on request", …
 */
export function parseMoneyText(input: string, opts: ParseMoneyOptions = {}): ParsedMoney {
  const text = input.trim();
  if (text === "") return { kind: "not_disclosed" };
  if (ON_REQUEST_RE.test(text)) return { kind: "on_request" };
  if (NOT_DISCLOSED_RE.test(text)) return { kind: "not_disclosed" };

  const { currency: detected, ambiguousDollar } = detectCurrency(text);
  const currency = detected ?? (ambiguousDollar || /\d/.test(text) ? opts.currencyHint : undefined);
  if (!currency) {
    return {
      kind: "unparseable",
      reason: `no determinable currency in ${JSON.stringify(text)} and no contextual currency`,
    };
  }

  // Strip currency markers, then look for "low - high" or a single number.
  let body = text;
  for (const code of Object.keys(EXPLICIT_CODES)) {
    body = body.replace(new RegExp(code.replace("$", "\\$"), "ig"), " ");
  }
  body = body.replace(/[£€¥₹$]/g, " ").trim();

  const rangeMatch = /^([\d.,\s]+[kmb]?)\s*(?:-|–|to)\s*([\d.,\s]+[kmb]?)$/i.exec(body);
  if (rangeMatch) {
    const low = parseNumberPart(rangeMatch[1].trim());
    const high = parseNumberPart(rangeMatch[2].trim());
    if (low === null || high === null) {
      return { kind: "unparseable", reason: `unreadable range ${JSON.stringify(text)}` };
    }
    return { kind: "range", lowMinor: low, highMinor: high, currency };
  }

  const amount = parseNumberPart(body);
  if (amount === null) {
    return { kind: "unparseable", reason: `unreadable amount ${JSON.stringify(text)}` };
  }
  return { kind: "amount", amountMinor: amount, currency };
}

/**
 * Interpret a raw value that may be a number (major units, e.g. dollars), a
 * string, or absent. `currencyHint` carries the caller's currency
 * determination; a numeric value with no hint is a parse failure — never USD.
 */
export function parseMoneyValue(
  value: unknown,
  opts: ParseMoneyOptions = {},
): ParsedMoney {
  if (value === null || value === undefined) return { kind: "not_disclosed" };
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return { kind: "unparseable", reason: "non-finite number" };
    if (value === 0) {
      // Listing sites emit 0 for "field left blank" far more often than for a
      // genuinely free business. Treating it as a real $0 would make the
      // listing look catastrophic instead of undisclosed.
      return { kind: "not_disclosed" };
    }
    if (!opts.currencyHint) {
      return { kind: "unparseable", reason: "numeric amount with no determinable currency" };
    }
    if (!Number.isInteger(value)) {
      // Deterministic string route for decimals, refusing sub-cent noise.
      const minor = decimalToMinor(String(value));
      if (minor === null) return { kind: "unparseable", reason: `unreadable number ${value}` };
      return { kind: "amount", amountMinor: minor, currency: opts.currencyHint };
    }
    return { kind: "amount", amountMinor: BigInt(value) * BigInt(100), currency: opts.currencyHint };
  }
  if (typeof value === "string") return parseMoneyText(value, opts);
  return { kind: "unparseable", reason: `unsupported money value type ${typeof value}` };
}

/** "$1.4M", "$410k", "£95k" — for plain-English score reasons. */
export function formatMinor(amountMinor: bigint, currency: CurrencyCode): string {
  const sym =
    currency === "USD" ? "$" : currency === "GBP" ? "£" : currency === "EUR" ? "€" : `${currency} `;
  const major = Number(amountMinor / BigInt(100)); // display only; storage stays bigint
  const abs = Math.abs(major);
  let num: string;
  if (abs >= 1_000_000) num = `${trimZeros((major / 1_000_000).toFixed(2))}M`;
  else if (abs >= 1_000) num = `${trimZeros((major / 1_000).toFixed(1))}k`;
  else num = String(major);
  return `${sym}${num}`;
}

function trimZeros(s: string): string {
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
}
