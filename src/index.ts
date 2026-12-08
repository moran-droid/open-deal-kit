/**
 * open-deal-kit — deal analysis for buying a small business.
 *
 *   scoreListing(listing, buyBox, config?)  → fit score with reasons and unknowns
 *   analyzeDeal(deal)                       → DSCR, loan sizing, add-back band, scenarios
 *   draftLoi(deal, options)                 → a plain letter-of-intent draft
 *   askingMultiples(listings, options?)     → medians and multiples across listings
 */

// Scoring
export {
  scoreListing,
  score,
  loadScoringConfig,
  summarizeReasons,
  DEFAULT_SCORING_CONFIG,
  RULE_REGISTRY,
  KNOCKOUT_EVALUATORS,
  SDE_IMPUTATION_MULTIPLE,
  thesisKeywordHit,
  ScoringConfigSchema,
} from "./scoring/index.js";
export type {
  ScoreListingResult,
  ScoreResult,
  ScoringConfig,
  RuleOutcome,
  RuleEvaluator,
  RuleInput,
  OnMissing,
  FitStatus,
  UnknownInput,
} from "./scoring/index.js";

// Inputs and canonical types
export { toCanonicalListing, toCriteria, ListingInputSchema, BuyBoxInputSchema } from "./input.js";
export type { ListingInput, BuyBoxInput, MoneyInput } from "./input.js";
export { BuyerCriteriaSchema } from "./types.js";
export type { BuyerCriteria, CanonicalListing, CanonicalMetric, MetricKind, MetricDisclosure } from "./types.js";
export { CANONICAL_SECTORS, FALLBACK_SECTORS, mapRawSector, sectorLabel, isCanonicalSector } from "./taxonomy.js";
export type { CanonicalSector } from "./taxonomy.js";
export { parseMoneyText, parseMoneyValue, formatMinor, decimalToMinor } from "./money.js";
export type { ParsedMoney } from "./money.js";

// Analysis
export { analyzeDeal, toTerms, DealInputSchema, TermsInputSchema, RISK_KEYS } from "./analysis/analyze.js";
export type { DealInput, DealAnalysis, TermsInput, RiskKey, ScenarioSummary, LegSummary } from "./analysis/analyze.js";
export {
  computeFinancialModel,
  computeDscrBand,
  maxPriceForDscr,
  monthlyPaymentMinor,
  defensibleAddBacksTotal,
  reconcileAdjustedSde,
  dollarsToMinor,
} from "./analysis/model.js";
export type { DscrBand } from "./analysis/model.js";
export { runScenario, runScenarios, legsError } from "./analysis/scenarios.js";
export type { ScenarioInput, ScenarioResult } from "./analysis/scenarios.js";
export { ANALYSIS_DEFAULTS } from "./analysis/types.js";
export type { FinancingTerms, FinancialModel, DebtLeg, AddBack, AddBackVerdict } from "./analysis/types.js";

// Letter of intent
export { draftLoi, LOI_SECTIONS, RISK_TERMS } from "./analysis/loi.js";
export type { LoiDraft, LoiOptions, LoiSection } from "./analysis/loi.js";

// Statistics
export {
  askingMultiples,
  computeStats,
  toStatsRows,
  dedupe,
  sectorOf,
  tradeOf,
  median,
  quartiles,
  MIN_CELL,
  SECTORS,
  TRADES,
  BANDS,
} from "./stats/askingMultiples.js";
export type { AskingMultiplesResult, AskingMultiplesOptions, StatsRow, Cell, Tables } from "./stats/askingMultiples.js";
export { parseCsv } from "./stats/csv.js";

// Text output
export { formatScore, formatAnalysis, formatStats, formatLoi } from "./format.js";
