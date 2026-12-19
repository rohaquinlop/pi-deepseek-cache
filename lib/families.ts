/**
 * Cache family registry.
 *
 * One entry per model family. Each entry owns everything that varies between
 * families: detection, USD pricing, plan credits, summarizer preference order,
 * and the OpenRouter vendor namespace. The extension gates every cache layer on
 * `isCacheOptimizedModel` and resolves display values through the helpers here.
 *
 * Pure by design — no pi runtime imports, so the registry stays unit-testable.
 */

import { estimateSavings, type PricingTier } from "./helpers.js";

export interface CreditTier {
  cacheHitPerToken: number;
  cacheMissPerToken: number;
  outputPerToken: number;
}

export interface CacheFamily {
  id: string;
  match(model: { id: string; provider: string }): boolean;
  /** Model ID (bare, without vendor prefix) → USD per 1M tokens. */
  pricing: Record<string, PricingTier>;
  /** Assumption shown in overlays when a registry price is used. */
  pricingNote?: string;
  /** Model-ID prefix → plan credits per token. A `null` value marks a SKU
   * that has no published credit rate, so a shorter prefix cannot claim it. */
  credits?: Record<string, CreditTier | null>;
  /** Cheap summarizer models in preference order. */
  summarizerModels: string[];
  /** Vendor namespace used in OpenRouter endpoint URLs. */
  openRouterVendor: string;
}

// ─── DeepSeek pricing ──────────────────────────────────────────
// Source: https://api-docs.deepseek.com/quick_start/pricing (verified 2026-12-19)
// Peak rates; off-peak rates are half of peak. Peak hours are 01:00-04:00 and
// 06:00-10:00 UTC, Monday-Friday. The legacy IDs deepseek-v4-flash and
// deepseek-v4-flash-vision-exp are still accepted and billed at the Flash price.

const DEEPSEEK_FLASH: PricingTier = {
  cacheHitPerM: 0.006,
  cacheMissPerM: 0.30,
  outputPerM: 1.20,
};
const DEEPSEEK_PRO: PricingTier = {
  cacheHitPerM: 0.044,
  cacheMissPerM: 1.32,
  outputPerM: 3.96,
};

// ─── MiMo pricing ──────────────────────────────────────────────
// USD per 1M tokens. Sources (verified 2026-09-22):
// - Xiaomi pay-as-you-go table: https://mimo.mi.com/docs/en-US/price/pay-as-you-go
// - models.dev and the installed pi catalog for the deprecated v2.5 ultraspeed SKU.

const MIMO_FLASH: PricingTier = {
  cacheHitPerM: 0.0028,
  cacheMissPerM: 0.14,
  outputPerM: 0.28,
};
const MIMO_PRO: PricingTier = {
  cacheHitPerM: 0.0036,
  cacheMissPerM: 0.435,
  outputPerM: 0.87,
};
const MIMO_V25_ULTRASPEED: PricingTier = {
  cacheHitPerM: 0.0108,
  cacheMissPerM: 1.305,
  outputPerM: 2.61,
};
const MIMO_V26_ULTRASPEED: PricingTier = {
  cacheHitPerM: 0.036,
  cacheMissPerM: 4.35,
  outputPerM: 8.7,
};

// Plan credits per token. Source:
// https://mimo.mi.com/docs/en-US/price/token-plan (verified 2026-09-22)
// Ultraspeed has no published credit rate, so it has no entry.

const MIMO_PRO_CREDITS: CreditTier = {
  cacheHitPerToken: 2.5,
  cacheMissPerToken: 300,
  outputPerToken: 600,
};
const MIMO_FLASH_CREDITS: CreditTier = {
  cacheHitPerToken: 2,
  cacheMissPerToken: 100,
  outputPerToken: 200,
};

// ─── Registry ──────────────────────────────────────────────────

export const CACHE_FAMILIES: CacheFamily[] = [
  {
    id: "deepseek",
    match: (m) =>
      modelTail(m.id).toLowerCase().startsWith("deepseek-") ||
      m.provider === "deepseek",
    pricing: {
      "deepseek-flash": DEEPSEEK_FLASH,
      "deepseek-v4-flash": DEEPSEEK_FLASH,
      "deepseek-v4-flash-vision-exp": DEEPSEEK_FLASH,
      "deepseek-v4-pro": DEEPSEEK_PRO,
    },
    pricingNote: "DeepSeek peak rates; off-peak is 50% lower",
    summarizerModels: ["deepseek-flash", "deepseek-v4-flash"],
    openRouterVendor: "deepseek",
  },
  {
    id: "mimo",
    match: (m) =>
      modelTail(m.id).toLowerCase().startsWith("mimo-") ||
      m.provider === "xiaomi" ||
      m.provider.startsWith("xiaomi-token-plan-"),
    pricing: {
      "mimo-v2.5": MIMO_FLASH,
      "mimo-v2.5-pro": MIMO_PRO,
      "mimo-v2.5-pro-ultraspeed": MIMO_V25_ULTRASPEED,
      "mimo-v2.6-flash": MIMO_FLASH,
      "mimo-v2.6-pro": MIMO_PRO,
      "mimo-v2.6-pro-ultraspeed": MIMO_V26_ULTRASPEED,
    },
    credits: {
      "mimo-v2.5": MIMO_FLASH_CREDITS,
      "mimo-v2.5-pro": MIMO_PRO_CREDITS,
      "mimo-v2.6-flash": MIMO_FLASH_CREDITS,
      "mimo-v2.6-pro": MIMO_PRO_CREDITS,
      // Explicit no-tier markers: ultraspeed has no published credit rate.
      // Longest-prefix matching must not fall back to the pro tier for it.
      "mimo-v2.5-pro-ultraspeed": null,
      "mimo-v2.6-pro-ultraspeed": null,
    },
    summarizerModels: ["mimo-v2.6-flash", "mimo-v2.5"],
    openRouterVendor: "xiaomi",
  },
];

interface IndexedPricing {
  tier: PricingTier;
  note?: string;
}

/** Flat model-prefix → USD tier index built from every family. */
const PRICING_INDEX: Record<string, IndexedPricing> = {};
for (const family of CACHE_FAMILIES) {
  for (const [key, tier] of Object.entries(family.pricing)) {
    PRICING_INDEX[key] = { tier, note: family.pricingNote };
  }
}

// ─── Detection ─────────────────────────────────────────────────

/**
 * The model ID without a vendor prefix. OpenRouter exposes IDs such as
 * `xiaomi/mimo-v2.6-flash`; the registry keys are bare (`mimo-v2.6-flash`).
 */
function modelTail(id: string): string {
  const slash = id.lastIndexOf("/");
  return slash === -1 ? id : id.slice(slash + 1);
}

export function isCacheOptimizedModel(
  model: { id: string; provider: string } | undefined,
): boolean {
  if (!model) return false;
  return CACHE_FAMILIES.some((family) => family.match(model));
}

export function findFamily(
  model: { id: string; provider: string } | undefined,
): CacheFamily | undefined {
  if (!model) return undefined;
  return CACHE_FAMILIES.find((family) => family.match(model));
}

// ─── Pricing resolution ────────────────────────────────────────

/**
 * Longest key in `table` that prefixes `modelId`. Longest wins so that
 * `mimo-v2.6-pro-ultraspeed` beats `mimo-v2.6-pro`.
 */
export function longestPrefixMatch<T>(
  modelId: string,
  table: Record<string, T>,
): T | undefined {
  let bestKey: string | undefined;
  for (const key of Object.keys(table)) {
    if (!modelId.startsWith(key)) continue;
    if (bestKey === undefined || key.length > bestKey.length) bestKey = key;
  }
  return bestKey === undefined ? undefined : table[bestKey];
}

function exactMatch<T>(modelId: string, table: Record<string, T>): T | undefined {
  return Object.prototype.hasOwnProperty.call(table, modelId)
    ? table[modelId]
    : undefined;
}

export type PricingSource = "registry" | "metadata";

export interface ResolvedPricing {
  tier: PricingTier;
  source: PricingSource;
  /** Assumption to surface in the overlay, if the price depends on one. */
  note?: string;
}

type PricingModel =
  | {
      id: string;
      provider?: string;
      cost?: { input?: number; cacheRead?: number; output?: number } | null;
    }
  | undefined;

/**
 * Resolve the USD tier for a model and record where it came from. Registry
 * prices win; pi model metadata is used for unlisted models that provide
 * non-zero cache-read pricing. Returns undefined when no usable price exists,
 * so callers can show savings as unavailable instead of pricing the model as
 * an unrelated tier.
 */
export function resolvePricing(model: PricingModel): ResolvedPricing | undefined {
  if (!model) return undefined;

  const registry = exactMatch(modelTail(model.id), PRICING_INDEX);
  if (registry) {
    return {
      tier: registry.tier,
      source: "registry",
      ...(registry.note ? { note: registry.note } : {}),
    };
  }

  const cacheRead = model.cost?.cacheRead ?? 0;
  if (cacheRead > 0) {
    return {
      tier: {
        cacheHitPerM: cacheRead,
        cacheMissPerM: model.cost?.input ?? 0,
        outputPerM: model.cost?.output ?? 0,
      },
      source: "metadata",
    };
  }

  return undefined;
}

/** Resolve the USD tier for a model, or undefined when no price is known. */
export function resolvePricingTier(model: PricingModel): PricingTier | undefined {
  return resolvePricing(model)?.tier;
}

/** Resolve the Token Plan credit tier, if the model has one. */
export function resolveCreditTier(
  modelId: string | undefined,
): CreditTier | undefined {
  if (!modelId) return undefined;
  const id = modelTail(modelId);
  for (const family of CACHE_FAMILIES) {
    if (!family.credits) continue;
    const match = longestPrefixMatch(id, family.credits);
    if (match !== undefined) return match ?? undefined;
  }
  return undefined;
}

// ─── Display helpers ───────────────────────────────────────────

/** Token Plan providers bill in credits; everything else bills in USD. */
export function resolveDisplayUnit(
  provider: string | undefined,
): "usd" | "credits" {
  return provider?.startsWith("xiaomi-token-plan-") ? "credits" : "usd";
}

/** Credits saved by serving `cacheRead` tokens from cache. */
export function estimateCreditSavings(
  cacheRead: number,
  tier: CreditTier,
): number {
  return cacheRead * (tier.cacheMissPerToken - tier.cacheHitPerToken);
}

/** Compact credit label, for example `2.98B credits`. */
export function formatCredits(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0 credits";
  const units: Array<[number, string]> = [
    [1e12, "T"],
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "K"],
  ];
  for (const [scale, suffix] of units) {
    if (value < scale) continue;
    const n = value / scale;
    const digits = n >= 10 ? 1 : 2;
    return `${n.toFixed(digits).replace(/\.0+$/, "")}${suffix} credits`;
  }
  return `${Math.round(value)} credits`;
}

/** Compact USD label, for example `$1.23` or `< $0.01`. */
export function formatUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "$0.00";
  return value >= 0.01 ? `$${value.toFixed(2)}` : "< $0.01";
}

export interface SavingsDisplay {
  pricing?: PricingTier;
  creditTier?: CreditTier;
  unit: "usd" | "credits";
}

/** Savings label for one session, or null when the unit has no tier. */
export function formatSessionSavings(
  stats: { cacheRead: number; input: number },
  display: SavingsDisplay,
): string | null {
  if (display.unit === "credits") {
    if (!display.creditTier) return "unavailable";
    return formatCredits(
      estimateCreditSavings(stats.cacheRead, display.creditTier),
    );
  }
  if (!display.pricing) return "unavailable";
  const { saved } = estimateSavings(
    stats.cacheRead,
    stats.input,
    0,
    display.pricing,
  );
  return formatUsd(saved);
}

// ─── Compaction and pin resolution ─────────────────────────────

/** Summarizer candidates for the active model's family. */
export function resolveSummarizerCandidates(
  model: { id: string; provider: string } | undefined,
): string[] {
  return findFamily(model)?.summarizerModels ?? [];
}

/** Minimal model shape needed to resolve a summarizer. */
export interface SummarizerModelRef {
  id: string;
  provider: string;
}

/** Registry surface used to resolve a summarizer (a subset of pi's ModelRegistry). */
export interface SummarizerRegistry<T extends SummarizerModelRef> {
  find(provider: string, modelId: string): T | undefined;
  /** Models with configured auth — pi's ModelRegistry.getAvailable(). */
  getAvailable(): T[];
}

/**
 * Pick the summarizer for the active model's family.
 *
 * Preference order: each candidate on the active provider, then each candidate
 * on any provider with configured auth, then the active model itself.
 *
 * The active-provider lookup deliberately does not re-check auth: this runs in
 * an active session whose model already authenticates that provider. The auth
 * filter for cross-provider candidates comes from `getAvailable()`.
 *
 * pi's extension-facing ModelRegistry has never exposed `listProviders()`;
 * scanning `getAvailable()` avoids that crash and skips providers the user has
 * no credentials for (for example a shared model id served by another gateway).
 */
export function pickSummarizerModel<T extends SummarizerModelRef>(
  candidates: readonly string[],
  activeModel: T | undefined,
  registry: SummarizerRegistry<T>,
): T | undefined {
  const activeProvider = activeModel?.provider;

  if (activeProvider) {
    for (const candidate of candidates) {
      const found = registry.find(activeProvider, candidate);
      if (found) return found;
    }
  }

  const available = registry.getAvailable();
  for (const candidate of candidates) {
    const found = available.find((model) => model.id === candidate);
    if (found) return found;
  }

  return activeModel;
}

/** OpenRouter vendor namespace for the active model's family. */
export function resolveOpenRouterVendor(
  model: { id: string; provider: string } | undefined,
): string | undefined {
  return findFamily(model)?.openRouterVendor;
}

// ─── Aggregate savings ─────────────────────────────────────────

export interface SessionStats {
  cacheRead: number;
  input: number;
  modelId?: string;
  provider?: string;
  /** Pi model metadata captured at session time, for unlisted model IDs. */
  cost?: { input?: number; cacheRead?: number; output?: number } | null;
}

export interface AggregateSavings {
  savedUsd: number;
  savedCredits: number;
  /** Sessions with no usable price for their billing unit. */
  unpricedSessions: number;
  hasUsdSessions: boolean;
  hasCreditSessions: boolean;
}

/**
 * Sum savings across stored sessions, pricing each session with its own model
 * tier and billing unit. Legacy sessions without a provider are treated as USD
 * and counted as unpriced if no model price resolves. Token-plan sessions with
 * no credit tier (for example without a model ID) are also counted as unpriced.
 */
export function aggregateSavings(
  sessions: Iterable<SessionStats>,
): AggregateSavings {
  let savedUsd = 0;
  let savedCredits = 0;
  let unpricedSessions = 0;
  let hasUsdSessions = false;
  let hasCreditSessions = false;

  for (const session of sessions) {
    if (resolveDisplayUnit(session.provider) === "credits") {
      hasCreditSessions = true;
      const tier = resolveCreditTier(session.modelId);
      if (tier) {
        savedCredits += estimateCreditSavings(session.cacheRead, tier);
      } else {
        unpricedSessions += 1;
      }
      continue;
    }
    hasUsdSessions = true;
    const tier = resolvePricingTier(
      session.modelId
        ? {
            id: session.modelId,
            provider: session.provider ?? "",
            cost: session.cost,
          }
        : undefined,
    );
    if (!tier) {
      unpricedSessions += 1;
      continue;
    }
    savedUsd += estimateSavings(session.cacheRead, session.input, 0, tier).saved;
  }

  return {
    savedUsd,
    savedCredits,
    unpricedSessions,
    hasUsdSessions,
    hasCreditSessions,
  };
}

/** Format aggregate savings for the overlay; returns null when there is nothing to show. */
export function formatAggregateSavings(agg: AggregateSavings): string | null {
  const parts: string[] = [];
  if (agg.savedUsd > 0) parts.push(formatUsd(agg.savedUsd));
  if (agg.savedCredits > 0) parts.push(formatCredits(agg.savedCredits));

  if (agg.unpricedSessions > 0) {
    if (parts.length === 0) {
      return `unavailable (${agg.unpricedSessions} unpriced)`;
    }
    parts.push(`${agg.unpricedSessions} unpriced`);
    return parts.join(" + ");
  }

  if (parts.length === 0) {
    if (agg.hasUsdSessions) parts.push(formatUsd(0));
    if (agg.hasCreditSessions) parts.push(formatCredits(0));
  }

  return parts.length > 0 ? parts.join(" + ") : null;
}
