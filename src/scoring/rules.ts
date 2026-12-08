/**
 * scoring/rules.ts — the rule registry.
 *
 * Rules read ONLY canonical metric kinds (asking_price, gross_revenue, sde…)
 * — never a site's UI label. Each returns pass / fail / unknown / skip;
 * policy for unknowns lives in config, not here.
 */

import type { CanonicalMetric } from "../types.js";
import { formatMinor } from "../money.js";
import { FALLBACK_SECTORS, sectorLabel } from "../taxonomy.js";
import type { Knockouts, RuleEvaluator, RuleInput } from "./types.js";

// ------------------------------------------------------------------- helpers

type MoneyLookup =
  | { kind: "amount"; minor: bigint; currency: string }
  | { kind: "undisclosed"; disclosure: string }
  | { kind: "foreign_currency"; currency: string }
  | { kind: "absent" };

function lookupMetric(
  metrics: CanonicalMetric[],
  metricKind: string,
  wantCurrency: string,
): MoneyLookup {
  const rows = metrics.filter((m) => m.metric === metricKind);
  if (rows.length === 0) return { kind: "absent" };
  const disclosed = rows.find((m) => m.disclosure === "disclosed" && m.amountMinor != null);
  if (disclosed) {
    if (disclosed.currency !== wantCurrency) {
      return { kind: "foreign_currency", currency: disclosed.currency ?? "?" };
    }
    return { kind: "amount", minor: BigInt(disclosed.amountMinor!), currency: wantCurrency };
  }
  return { kind: "undisclosed", disclosure: rows[0].disclosure };
}

function humanDisclosure(d: string): string {
  switch (d) {
    case "on_request":
      return "available on request";
    case "behind_auth":
      return "behind a login";
    default:
      return "not disclosed";
  }
}

interface RangeRuleSpec {
  metricKind: string;
  metricNoun: string; // "revenue", "SDE", "asking price"
  min: (i: RuleInput) => number | undefined;
  max: (i: RuleInput) => number | undefined;
}

function rangeRule(spec: RangeRuleSpec): RuleEvaluator {
  return (input) => {
    const min = spec.min(input);
    const max = spec.max(input);
    if (min == null && max == null) return { verdict: "skip" };

    const found = lookupMetric(input.metrics, spec.metricKind, input.criteria.currency);
    switch (found.kind) {
      case "absent":
        return {
          verdict: "unknown",
          missingInput: spec.metricKind,
          reason: `${cap(spec.metricNoun)} not reported by the listing`,
        };
      case "undisclosed":
        return {
          verdict: "unknown",
          missingInput: spec.metricKind,
          reason: `${cap(spec.metricNoun)} is ${humanDisclosure(found.disclosure)}`,
        };
      case "foreign_currency":
        // A GBP figure is NOT comparable to USD bounds without an FX policy —
        // and inventing one silently is how a GBP listing "becomes" USD.
        return {
          verdict: "unknown",
          missingInput: `${spec.metricKind}_in_${input.criteria.currency}`,
          reason: `${cap(spec.metricNoun)} is listed in ${found.currency}, not comparable to your ${input.criteria.currency} range`,
        };
      case "amount": {
        const v = found.minor;
        const fmtV = formatMinor(v, found.currency);
        if (min != null && v < BigInt(min)) {
          return {
            verdict: "fail",
            reason: `${cap(spec.metricNoun)} ${fmtV} is below your ${formatMinor(BigInt(min), input.criteria.currency)} minimum`,
          };
        }
        if (max != null && v > BigInt(max)) {
          return {
            verdict: "fail",
            reason: `${cap(spec.metricNoun)} ${fmtV} is above your ${formatMinor(BigInt(max), input.criteria.currency)} maximum`,
          };
        }
        return { verdict: "pass", reason: `${cap(spec.metricNoun)} ${fmtV} is in range` };
      }
    }
  };
}

function cap(s: string): string {
  // Keep acronyms as-is ("SDE"), capitalise plain nouns ("revenue").
  return s === s.toLowerCase() ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

// -------------------------------------------------------------------- rules

const countryAllowed: RuleEvaluator = ({ listing, criteria }) => {
  if (!listing.countryIso2) {
    return {
      verdict: "unknown",
      missingInput: "country",
      reason: "Listing country could not be determined",
    };
  }
  return criteria.countries.includes(listing.countryIso2)
    ? { verdict: "pass", reason: `Located in ${listing.countryIso2}` }
    : {
        verdict: "fail",
        reason: `Located in ${listing.countryIso2}, outside your target countries (${criteria.countries.join(", ")})`,
      };
};

const sectorNotExcluded: RuleEvaluator = ({ listing, criteria }) => {
  const excluded = criteria.excludedSectors ?? [];
  if (excluded.length === 0) return { verdict: "skip" };
  if (listing.sectors.length === 0) {
    return {
      verdict: "unknown",
      missingInput: "sector",
      reason: "Industry could not be classified, so exclusions could not be checked",
    };
  }
  const hit = listing.sectors.find((s) => excluded.includes(s));
  return hit
    ? { verdict: "fail", reason: `${sectorLabel(hit)} is on your excluded-industry list` }
    : { verdict: "pass", reason: "No excluded industry" };
};

const sectorMatch: RuleEvaluator = ({ listing, criteria }) => {
  const targets = criteria.sectors ?? [];
  if (targets.length === 0) return { verdict: "skip" };
  if (listing.sectors.length === 0) {
    return {
      verdict: "unknown",
      missingInput: "sector",
      reason: `Industry could not be classified (listing says: ${listing.sectorRawPath ?? "nothing"})`,
    };
  }
  const hit = listing.sectors.find((s) => targets.includes(s));
  return hit
    ? { verdict: "pass", reason: `${sectorLabel(hit)} is a target sector` }
    : {
        verdict: "fail",
        reason: `${listing.sectors.map(sectorLabel).join("/")} is outside your target sectors`,
      };
};

const stateMatch: RuleEvaluator = ({ listing, criteria }) => {
  const states = criteria.states ?? [];
  if (states.length === 0) return { verdict: "skip" };
  if (!listing.subdivisionIso) {
    return {
      verdict: "unknown",
      missingInput: "state",
      reason: "Listing state/region could not be determined",
    };
  }
  const code = listing.subdivisionIso.split("-")[1];
  const where = listing.city ? `${listing.city} (${code})` : code;
  // Fifty state codes in one sentence read as a bug, so long lists are summarised.
  const focus = states.length >= 45 ? "nationwide" : states.length > 8 ? `${states.slice(0, 6).join("/")} and ${states.length - 6} more` : states.join("/");
  return states.includes(code)
    ? { verdict: "pass", reason: `${where} is within your ${focus} focus` }
    : { verdict: "fail", reason: `${where} is outside your ${focus} focus` };
};

const priceInRange = rangeRule({
  metricKind: "asking_price",
  metricNoun: "asking price",
  min: (i) => i.criteria.priceMinMinor,
  max: (i) => i.criteria.priceMaxMinor,
});

const revenueInRange = rangeRule({
  metricKind: "gross_revenue",
  metricNoun: "revenue",
  min: (i) => i.criteria.revenueMinMinor,
  max: (i) => i.criteria.revenueMaxMinor,
});

/**
 * A rule-of-thumb multiple for small owner-operated businesses: asking price
 * is often around three times SDE. Used ONLY to estimate an undisclosed SDE
 * from a disclosed asking price (see sdeInRange); never as a valuation.
 */
export const SDE_IMPUTATION_MULTIPLE = BigInt(3);

const sdeRangeStrict = rangeRule({
  metricKind: "sde",
  metricNoun: "SDE",
  min: (i) => i.criteria.sdeMinMinor,
  max: (i) => i.criteria.sdeMaxMinor,
});

/**
 * SDE, falling back to an estimate from the asking price when the seller
 * hides the earnings.
 *
 * Withheld SDE is the single most common reason a listing cannot be scored.
 * A business asking $1.5M is, on the usual 3x, earning somewhere near $500k,
 * and that is enough to decide whether it is worth an enquiry.
 *
 * Properties this keeps, deliberately:
 *
 *   - An estimate that clears the buyer's floor PASSES, and the reason says
 *     in plain words that it is an estimate to confirm with the seller. Many
 *     sites hide earnings on every listing; holding all of those for manual
 *     review would mean nothing from them ever qualifies. Asking is how the
 *     real number arrives.
 *   - It only rescues; it never rejects. If the imputed figure is BELOW the
 *     buyer's floor the listing is held for review, not failed on a guess.
 *     Killing a real deal on arithmetic is a worse error than looking at a
 *     bad one.
 *   - The estimate is never written back as the listing's SDE. It lives only
 *     in the reason text.
 */
const sdeInRange: RuleEvaluator = (input) => {
  const strict = sdeRangeStrict(input);
  if (strict.verdict !== "unknown" || !String(strict.missingInput ?? "").startsWith("sde")) {
    return strict;
  }

  const min = input.criteria.sdeMinMinor;
  if (min == null) return strict;

  const ask = lookupMetric(input.metrics, "asking_price", input.criteria.currency);
  if (ask.kind !== "amount") return strict;

  const imputed = ask.minor / SDE_IMPUTATION_MULTIPLE;
  const fmtImputed = formatMinor(imputed, ask.currency);
  const fmtAsk = formatMinor(ask.minor, ask.currency);
  const fmtMin = formatMinor(BigInt(min), input.criteria.currency);

  if (imputed >= BigInt(min)) {
    return {
      verdict: "pass",
      reason: `SDE undisclosed — estimated ${fmtImputed} from the ${fmtAsk} asking price at ${SDE_IMPUTATION_MULTIPLE}x, which clears your ${fmtMin} minimum. Confirm with the broker.`,
    };
  }
  return {
    verdict: "unknown",
    missingInput: "sde",
    reason: `SDE undisclosed — estimated ${fmtImputed} from the ${fmtAsk} asking price at ${SDE_IMPUTATION_MULTIPLE}x, below your ${fmtMin} minimum. Held for review rather than rejected on an estimate.`,
  };
};

/**
 * Knockout-only variant of the price rule: it fails ONLY above the maximum.
 * "Below your minimum" is a soft mismatch (cheap add-on deals exist); "above
 * your maximum" means the buyer cannot close — that is the hard knockout.
 */
const priceOverMax = rangeRule({
  metricKind: "asking_price",
  metricNoun: "asking price",
  min: () => undefined,
  max: (i) => i.criteria.priceMaxMinor,
});

const keywordMatch: RuleEvaluator = ({ listing, criteria }) => {
  const kws = criteria.keywords ?? [];
  if (kws.length === 0) return { verdict: "skip" };
  const hay = `${listing.title} ${listing.descriptionText ?? ""} ${listing.sectorRawPath ?? ""}`.toLowerCase();
  const hit = kws.find((k) => hay.includes(k.toLowerCase()));
  return hit
    ? { verdict: "pass", reason: `Mentions "${hit}"` }
    : { verdict: "fail", reason: `No mention of ${kws.map((k) => `"${k}"`).join(", ")}` };
};

/*
 * DOES THIS BUSINESS MATCH THE THESIS AT ALL?
 *
 * Without this, a pest control company can qualify against a digital-
 * marketing buy box on price, state and SDE, while its own reason list says
 * "No mention of 'marketing', 'seo'…". Failing to be what the buyer asked for
 * would cost a few points and nothing else.
 *
 * Two simpler gates do not catch it:
 *
 *   wrongKeyword — off by default, so "no mention of anything you are
 *                  looking for" only shades the score.
 *   wrongSector  — compares the taxonomy against the buy box sectors, and the
 *                  generic buckets make that comparison too loose.
 *
 * So this asks the question once, across BOTH signals: if the buy box states
 * a thesis — an industry list, a keyword list, or both — a listing that
 * matches NEITHER is a fail. Not an unknown. A business that is plainly
 * something else is not missing information; it is the wrong business.
 *
 * It stays quiet when there is no thesis to test against, and it stays quiet
 * when the listing gives nothing to test WITH — a listing with no title, no
 * description and no sector really is an unknown.
 */

/**
 * Where a buy-box keyword has to appear to count as "this business IS that".
 *
 * A keyword anywhere in the description is not evidence: a trucking company
 * mentions its "outsourced accounting", a contractor its "word-of-mouth
 * marketing". Nearly every listing mentions marketing somewhere. A listing
 * says what it is in its title, its category and its opening line.
 */
const OPENING_CHARS = 300;
// A stem ("advertis") may run on; an abbreviation ("seo", "cpa", "ppc") must
// be the whole word, or Seoul is an SEO agency and a CPAP store a CPA firm.
const kwRegex = (k: string, flags = "i") => {
  const esc = k.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${esc}${k.length <= 4 ? "\\b" : ""}`, flags);
};

/**
 * What a business calls itself: "marketing agency", "SEO and link-building
 * firm", "a boutique firm specializing in web design". A garage-door company
 * that grew "with minimal marketing" uses the word without being the thing.
 */
const ENTITY = "(?:agency|agencies|firm|company|consultancy|studio|shop|provider|business|practice|services|group|platform|network)";
function saysWhatItIs(text: string, keyword: string): boolean {
  const k = keyword.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s-]+");
  const t = text.toLowerCase().replace(/[‐-―]/g, "-");
  const after = new RegExp(`\\b${k}\\w*(?:[\\s,&/+-]+[\\w-]+){0,4}?[\\s-]+${ENTITY}\\b`);
  const before = new RegExp(`\\b${ENTITY}\\b[^.]{0,40}?\\b(?:specializ|specialis|focus|offering|providing|delivering|dedicated to)\\w*[^.]{0,30}?\\b${k}`);
  return after.test(t) || before.test(t);
}

export function thesisKeywordHit(
  l: { title: string; sector: string | null; description: string | null },
  keywords: readonly string[],
): { keyword: string; where: "title" | "category" | "opening" } | null {
  const desc = l.description ?? "";
  const first = (text: string) => keywords.find((k) => kwRegex(k).test(text));
  const t = first(l.title);
  if (t) return { keyword: t, where: "title" };
  // A site's category is a filing decision, often a loose one. It counts when
  // the listing's own words back it up — or when there are no words to check
  // it against.
  const c = first(l.sector ?? "");
  if (c && (desc.trim().length < 80 || first(desc))) return { keyword: c, where: "category" };
  // The opening counts when it says what the business IS. A description that
  // talks about the company's own marketing does not: every e-commerce
  // brand's does.
  const opening = desc.slice(0, OPENING_CHARS);
  const o = keywords.find((k) => saysWhatItIs(opening, k));
  return o ? { keyword: o, where: "opening" } : null;
}

const thesisMatch: RuleEvaluator = ({ listing, criteria }) => {
  const kws = criteria.keywords ?? [];
  const targets = criteria.sectors ?? [];
  if (kws.length === 0 && targets.length === 0) return { verdict: "skip" };

  const hay = `${listing.title} ${listing.descriptionText ?? ""} ${listing.sectorRawPath ?? ""}`
    .trim()
    .toLowerCase();
  /*
   * A catch-all sector is not a thesis match.
   *
   * "Professional services" in a buy box maps to the taxonomy bucket
   * `services` — and so does an HVAC contractor, a veterinary practice and a
   * boiler repair shop. Accepting that as evidence the business is what the
   * buyer asked for would let an HVAC company score highly against a
   * marketing thesis. A named trade counts; the bucket everything falls into
   * does not, and such a listing has to earn its pass on a keyword instead.
   */
  // The one exception: a buyer who targets a catch-all bucket and gives no
  // keywords has nothing narrower to be held to, so the bucket itself counts.
  const isCatchAll = (x: string) => (FALLBACK_SECTORS as ReadonlySet<string>).has(x);
  const sectorHit =
    targets.length > 0
      ? listing.sectors.find((x) => targets.includes(x) && (kws.length === 0 || !isCatchAll(x)))
      : undefined;
  const hit = thesisKeywordHit({ title: listing.title, sector: listing.sectorRawPath ?? null, description: listing.descriptionText ?? null }, kws);

  if (sectorHit) return { verdict: "pass", reason: `${sectorLabel(sectorHit)} is a target sector` };
  if (hit) {
    const where = { title: "in its title", category: "in its category", opening: "in its opening line" }[hit.where];
    return { verdict: "pass", reason: `Says "${hit.keyword}" ${where}` };
  }

  // Nothing to read: genuinely unknown rather than wrong.
  if (!hay && listing.sectors.length === 0) {
    return {
      verdict: "unknown",
      missingInput: "sector",
      reason: "The listing says nothing we can match against your criteria",
    };
  }

  // No keywords to test with, and the industry could not be classified:
  // there is no evidence either way. Unknown, not wrong.
  if (kws.length === 0 && listing.sectors.length === 0) {
    return {
      verdict: "unknown",
      missingInput: "sector",
      reason: "Industry could not be classified, so it could not be matched against your target sectors",
    };
  }

  const what = listing.sectors.length > 0 ? listing.sectors.map(sectorLabel).join("/") : "This business";
  return {
    verdict: "fail",
    reason: `${what} is not what you are looking for — no target industry and none of your keywords appear`,
  };
};

/**
 * The mirror of keywordMatch, and deliberately a separate rule rather than a
 * flag on it. One rule that flips meaning depending on which list fed it is
 * how an avoid-list ends up scored as a wish-list.
 */
const excludedKeyword: RuleEvaluator = ({ listing, criteria }) => {
  const kws = criteria.excludedKeywords ?? [];
  if (kws.length === 0) return { verdict: "skip" };
  const hay = `${listing.title} ${listing.descriptionText ?? ""} ${listing.sectorRawPath ?? ""}`.toLowerCase();
  const hit = kws.find((k) => hay.includes(k.toLowerCase()));
  return hit
    ? { verdict: "fail", reason: `Mentions "${hit}", which you ruled out` }
    : { verdict: "pass", reason: "Mentions nothing you ruled out" };
};

/**
 * Do the published numbers agree with each other?
 *
 * Listing data is messy: an asking price typed as "5", or a price that is a
 * fraction of one year's stated earnings. Such a listing passes every range
 * rule — the price is inside the range, the SDE is inside the range — unless
 * something compares the two numbers to each other.
 *
 * No business changes hands at 0.2x SDE. A figure like that is not a bargain
 * the market overlooked; it is a listing whose numbers contradict each other,
 * and the right response is to look at it rather than to buy it or bin it.
 *
 * So this returns UNKNOWN, not fail. Configured with onMissing:
 * "needs_review" it raises the engine's review flag — the path for "looks
 * strong but a person should decide". Failing it would push a possibly-real
 * deal down the ranking on one bad field; rejecting it would hide a listing
 * that might just have a typo.
 *
 * The band is deliberately wide. 0.5x to 20x is not a view about what a
 * business is worth — an aggressive multiple is a negotiation, not an error.
 * It only catches numbers that cannot both be true.
 */
const IMPLAUSIBLE_BELOW = 0.5;
const IMPLAUSIBLE_ABOVE = 20;

const priceCoherent: RuleEvaluator = ({ metrics }) => {
  const amount = (kind: string): number | null => {
    const m = metrics.find((x) => x.metric === kind && x.disclosure === "disclosed");
    return m?.amountMinor == null ? null : Number(m.amountMinor);
  };
  const price = amount("asking_price");
  if (price === null) return { verdict: "skip" };

  // SDE is the right denominator; revenue is the fallback when SDE is not
  // published, using a much looser band because revenue multiples vary far
  // more by trade than earnings multiples do.
  const sde = amount("sde");
  const revenue = amount("gross_revenue");
  const basis = sde !== null ? "sde" : revenue !== null ? "revenue" : null;
  if (basis === null) return { verdict: "skip" };

  const denominator = basis === "sde" ? sde! : revenue!;
  if (denominator <= 0) return { verdict: "skip" };

  const multiple = price / denominator;
  const low = basis === "sde" ? IMPLAUSIBLE_BELOW : 0.05;
  const high = basis === "sde" ? IMPLAUSIBLE_ABOVE : 40;
  const label = basis === "sde" ? "SDE" : "revenue";

  if (multiple < low || multiple > high) {
    return {
      verdict: "unknown",
      missingInput: "credible_price",
      reason:
        `The published numbers disagree: asking price is ${multiple.toFixed(2)}x ${label}, ` +
        `which no business trades at. One of the two figures is wrong — worth a look before anything else.`,
    };
  }
  return {
    verdict: "pass",
    reason: `Asking price is ${multiple.toFixed(1)}x ${label} — a believable range`,
  };
};

// ------------------------------------------------------------------ registry

export const RULE_REGISTRY: Record<string, RuleEvaluator> = {
  country_allowed: countryAllowed,
  sector_not_excluded: sectorNotExcluded,
  sector_match: sectorMatch,
  state_match: stateMatch,
  price_in_range: priceInRange,
  revenue_in_range: revenueInRange,
  sde_in_range: sdeInRange,
  keyword_match: keywordMatch,
  excluded_keyword: excludedKeyword,
  price_coherent: priceCoherent,
};

/**
 * Knockout wiring: when the named config flag is on and the underlying rule
 * FAILS (never when it is unknown), the listing short-circuits to rejected.
 * Unknown on a knockout rule is exactly the case that must NOT reject.
 */
export const KNOCKOUT_EVALUATORS: Record<keyof Knockouts, RuleEvaluator> = {
  wrongCountry: countryAllowed,
  wrongState: stateMatch,
  excludedSector: sectorNotExcluded,
  excludedKeyword,
  overMaxPrice: priceOverMax,
  wrongSector: sectorMatch,
  wrongKeyword: keywordMatch,
  offThesis: thesisMatch,
};
