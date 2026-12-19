import { describe, it, expect } from "vitest";
import {
  CACHE_FAMILIES,
  aggregateSavings,
  estimateCreditSavings,
  findFamily,
  formatAggregateSavings,
  formatCredits,
  formatSessionSavings,
  isCacheOptimizedModel,
  longestPrefixMatch,
  pickSummarizerModel,
  resolveCreditTier,
  resolveDisplayUnit,
  resolveOpenRouterVendor,
  resolvePricing,
  resolvePricingTier,
  resolveSummarizerCandidates,
} from "../lib/families.js";

// ═══════════════════════════════════════════════════════════════════════════
// Detection
// ═══════════════════════════════════════════════════════════════════════════

describe("isCacheOptimizedModel", () => {
  it("returns false for undefined", () => {
    expect(isCacheOptimizedModel(undefined)).toBe(false);
  });

  it("matches MiMo model IDs on any provider", () => {
    expect(isCacheOptimizedModel({ id: "mimo-v2.5", provider: "nan" })).toBe(true);
    expect(isCacheOptimizedModel({ id: "mimo-v2.6-pro", provider: "xiaomi" })).toBe(true);
    expect(isCacheOptimizedModel({ id: "mimo-v2.6-flash", provider: "custom-proxy" })).toBe(true);
  });

  it("matches vendor-prefixed OpenRouter IDs", () => {
    expect(isCacheOptimizedModel({ id: "xiaomi/mimo-v2.6-flash", provider: "openrouter" })).toBe(true);
    expect(isCacheOptimizedModel({ id: "deepseek/deepseek-v4-flash", provider: "openrouter" })).toBe(true);
  });

  it("matches xiaomi providers", () => {
    expect(isCacheOptimizedModel({ id: "mimo-v2.5", provider: "xiaomi" })).toBe(true);
    expect(isCacheOptimizedModel({ id: "mimo-v2.5", provider: "xiaomi-token-plan-ams" })).toBe(true);
    expect(isCacheOptimizedModel({ id: "mimo-v2.5", provider: "xiaomi-token-plan-cn" })).toBe(true);
    expect(isCacheOptimizedModel({ id: "mimo-v2.5", provider: "xiaomi-token-plan-sgp" })).toBe(true);
  });

  it("keeps matching DeepSeek", () => {
    expect(isCacheOptimizedModel({ id: "deepseek-v4-pro", provider: "nan" })).toBe(true);
    expect(isCacheOptimizedModel({ id: "deepseek-chat", provider: "deepseek" })).toBe(true);
    expect(isCacheOptimizedModel({ id: "DEEPSEEK-CHAT", provider: "custom" })).toBe(true);
  });

  it("rejects unrelated models", () => {
    expect(isCacheOptimizedModel({ id: "qwen3.6", provider: "nan" })).toBe(false);
    expect(isCacheOptimizedModel({ id: "claude-sonnet-4-5", provider: "anthropic" })).toBe(false);
    expect(isCacheOptimizedModel({ id: "gpt-4o", provider: "openai" })).toBe(false);
  });

  it("findFamily returns the matched family", () => {
    expect(findFamily({ id: "mimo-v2.5", provider: "xiaomi" })?.id).toBe("mimo");
    expect(findFamily({ id: "deepseek-v4-pro", provider: "nan" })?.id).toBe("deepseek");
    expect(findFamily(undefined)).toBeUndefined();
    expect(findFamily({ id: "gpt-4o", provider: "openai" })).toBeUndefined();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Longest-prefix matching
// ═══════════════════════════════════════════════════════════════════════════

describe("longestPrefixMatch", () => {
  const table = { "mimo-v2.6-pro": "pro", "mimo-v2.6-pro-ultraspeed": "ultra" };

  it("prefers the longest matching key", () => {
    expect(longestPrefixMatch("mimo-v2.6-pro-ultraspeed", table)).toBe("ultra");
    expect(longestPrefixMatch("mimo-v2.6-pro-lite", table)).toBe("pro");
  });

  it("returns undefined when nothing matches", () => {
    expect(longestPrefixMatch("gpt-4o", table)).toBeUndefined();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// USD price resolution
// ═══════════════════════════════════════════════════════════════════════════

describe("resolvePricingTier", () => {
  it("returns flash pricing for mimo-v2.6-flash", () => {
    const tier = resolvePricingTier({ id: "mimo-v2.6-flash", provider: "xiaomi" })!;
    expect(tier.cacheHitPerM).toBe(0.0028);
    expect(tier.cacheMissPerM).toBe(0.14);
    expect(tier.outputPerM).toBe(0.28);
  });

  it("returns pro pricing for mimo-v2.6-pro", () => {
    const tier = resolvePricingTier({ id: "mimo-v2.6-pro", provider: "xiaomi" })!;
    expect(tier.cacheHitPerM).toBe(0.0036);
    expect(tier.cacheMissPerM).toBe(0.435);
  });

  it("gives mimo-v2.6-pro-ultraspeed its own tier", () => {
    const tier = resolvePricingTier({ id: "mimo-v2.6-pro-ultraspeed", provider: "xiaomi" })!;
    expect(tier.cacheHitPerM).toBe(0.036);
    expect(tier.cacheMissPerM).toBe(4.35);
    expect(tier.outputPerM).toBe(8.7);
  });

  it("gives mimo-v2.5-pro-ultraspeed its own tier", () => {
    const tier = resolvePricingTier({ id: "mimo-v2.5-pro-ultraspeed", provider: "xiaomi" })!;
    expect(tier.cacheHitPerM).toBe(0.0108);
    expect(tier.cacheMissPerM).toBe(1.305);
    expect(tier.outputPerM).toBe(2.61);
  });

  it("resolves vendor-prefixed IDs", () => {
    const tier = resolvePricingTier({ id: "xiaomi/mimo-v2.6-flash", provider: "openrouter" })!;
    expect(tier.cacheHitPerM).toBe(0.0028);
  });

  it("uses DeepSeek's current peak prices for the canonical id", () => {
    expect(resolvePricingTier({ id: "deepseek-flash", provider: "deepseek" })).toEqual({
      cacheHitPerM: 0.006,
      cacheMissPerM: 0.3,
      outputPerM: 1.2,
    });
    expect(resolvePricingTier({ id: "deepseek-v4-pro", provider: "deepseek" })).toEqual({
      cacheHitPerM: 0.044,
      cacheMissPerM: 1.32,
      outputPerM: 3.96,
    });
  });

  it("bills legacy DeepSeek flash ids at the flash price", () => {
    const canonical = resolvePricingTier({ id: "deepseek-flash", provider: "deepseek" });
    expect(resolvePricingTier({ id: "deepseek-v4-flash", provider: "nan" })).toEqual(canonical);
    expect(
      resolvePricingTier({ id: "deepseek-v4-flash-vision-exp", provider: "deepseek" }),
    ).toEqual(canonical);
  });

  it("records the pricing source and peak-rate note", () => {
    const resolved = resolvePricing({ id: "deepseek/deepseek-flash", provider: "openrouter" });
    expect(resolved?.source).toBe("registry");
    expect(resolved?.note).toMatch(/peak/i);
  });

  it("falls back to pi metadata for unlisted models", () => {
    const resolved = resolvePricing({
      id: "mimo-v2.7-flash",
      provider: "xiaomi",
      cost: { input: 0.2, cacheRead: 0.004, output: 0.4 },
    });
    expect(resolved?.source).toBe("metadata");
    expect(resolved?.note).toBeUndefined();
    expect(resolved?.tier.cacheHitPerM).toBe(0.004);
    expect(resolved?.tier.cacheMissPerM).toBe(0.2);
    expect(resolved?.tier.outputPerM).toBe(0.4);
  });

  it("returns undefined when metadata costs are zero and no registry price exists", () => {
    const tier = resolvePricingTier({
      id: "mimo-v2.7-flash",
      provider: "xiaomi-token-plan-sgp",
      cost: { input: 0, cacheRead: 0, output: 0 },
    });
    expect(tier).toBeUndefined();
  });

  it("returns undefined for unmatched or prefix-suffixed ids", () => {
    expect(resolvePricingTier({ id: "deepseek-chat", provider: "deepseek" })).toBeUndefined();
    expect(resolvePricing({ id: "deepseek-unknown", provider: "deepseek" })).toBeUndefined();
    expect(
      resolvePricingTier({ id: "deepseek-v4-flash-lite", provider: "deepseek" }),
    ).toBeUndefined();
    expect(
      resolvePricingTier({ id: "deepseek-v4-pro-lite", provider: "deepseek" }),
    ).toBeUndefined();
    expect(
      resolvePricingTier({ id: "mimo-v2.6-flash-lite", provider: "xiaomi" }),
    ).toBeUndefined();
  });

  it("returns undefined for undefined", () => {
    expect(resolvePricingTier(undefined)).toBeUndefined();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Plan credits
// ═══════════════════════════════════════════════════════════════════════════

describe("resolveCreditTier", () => {
  it("resolves v2.5 and v2.6 pro tiers", () => {
    for (const id of ["mimo-v2.5-pro", "mimo-v2.6-pro"]) {
      const tier = resolveCreditTier(id);
      expect(tier).toEqual({ cacheHitPerToken: 2.5, cacheMissPerToken: 300, outputPerToken: 600 });
    }
  });

  it("resolves v2.5 and v2.6 flash tiers", () => {
    for (const id of ["mimo-v2.5", "mimo-v2.6-flash"]) {
      const tier = resolveCreditTier(id);
      expect(tier).toEqual({ cacheHitPerToken: 2, cacheMissPerToken: 100, outputPerToken: 200 });
    }
  });

  it("returns undefined for ultraspeed and unknown models", () => {
    expect(resolveCreditTier("mimo-v2.6-pro-ultraspeed")).toBeUndefined();
    expect(resolveCreditTier("mimo-v2.5-pro-ultraspeed")).toBeUndefined();
    expect(resolveCreditTier("deepseek-flash")).toBeUndefined();
    expect(resolveCreditTier("deepseek-v4-flash")).toBeUndefined();
    expect(resolveCreditTier(undefined)).toBeUndefined();
  });
});

describe("estimateCreditSavings", () => {
  it("computes pro savings at 297.5 credits per cached token", () => {
    const tier = resolveCreditTier("mimo-v2.6-pro")!;
    expect(estimateCreditSavings(1_000_000, tier)).toBe(297_500_000);
  });

  it("computes flash savings at 98 credits per cached token", () => {
    const tier = resolveCreditTier("mimo-v2.6-flash")!;
    expect(estimateCreditSavings(1_000_000, tier)).toBe(98_000_000);
  });

  it("returns 0 for no cache reads", () => {
    const tier = resolveCreditTier("mimo-v2.6-pro")!;
    expect(estimateCreditSavings(0, tier)).toBe(0);
  });
});

describe("formatCredits", () => {
  it("formats billions compactly", () => {
    expect(formatCredits(2_980_000_000)).toBe("2.98B credits");
    expect(formatCredits(82_000_000_000)).toBe("82B credits");
  });

  it("formats smaller units", () => {
    expect(formatCredits(1_500_000)).toBe("1.50M credits");
    expect(formatCredits(950)).toBe("950 credits");
  });

  it("formats zero and invalid values", () => {
    expect(formatCredits(0)).toBe("0 credits");
    expect(formatCredits(-5)).toBe("0 credits");
    expect(formatCredits(Number.NaN)).toBe("0 credits");
  });
});

describe("resolveDisplayUnit", () => {
  it("uses credits for token-plan providers", () => {
    expect(resolveDisplayUnit("xiaomi-token-plan-ams")).toBe("credits");
    expect(resolveDisplayUnit("xiaomi-token-plan-cn")).toBe("credits");
    expect(resolveDisplayUnit("xiaomi-token-plan-sgp")).toBe("credits");
  });

  it("uses USD for everything else", () => {
    expect(resolveDisplayUnit("xiaomi")).toBe("usd");
    expect(resolveDisplayUnit("openrouter")).toBe("usd");
    expect(resolveDisplayUnit("deepseek")).toBe("usd");
    expect(resolveDisplayUnit(undefined)).toBe("usd");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Summarizer and vendor resolution
// ═══════════════════════════════════════════════════════════════════════════

describe("resolveSummarizerCandidates", () => {
  it("returns the MiMo preference list", () => {
    expect(resolveSummarizerCandidates({ id: "mimo-v2.6-pro", provider: "xiaomi" })).toEqual([
      "mimo-v2.6-flash",
      "mimo-v2.5",
    ]);
  });

  it("returns the DeepSeek preference list", () => {
    expect(resolveSummarizerCandidates({ id: "deepseek-v4-pro", provider: "nan" })).toEqual([
      "deepseek-flash",
      "deepseek-v4-flash",
    ]);
  });

  it("returns an empty list for unknown models", () => {
    expect(resolveSummarizerCandidates({ id: "gpt-4o", provider: "openai" })).toEqual([]);
    expect(resolveSummarizerCandidates(undefined)).toEqual([]);
  });
});

describe("pickSummarizerModel", () => {
  const model = (id: string, provider: string) => ({ id, provider });

  it("prefers a candidate on the active provider", () => {
    const active = model("deepseek-v4-pro", "deepseek");
    const picked = pickSummarizerModel(["deepseek-v4-flash"], active, {
      find: (provider, id) =>
        provider === "deepseek" && id === "deepseek-v4-flash"
          ? model(id, provider)
          : undefined,
      getAvailable: () => [model("deepseek-v4-flash", "opencode")],
    });

    expect(picked).toEqual(model("deepseek-v4-flash", "deepseek"));
  });

  it("falls back to a candidate on another provider with configured auth", () => {
    const active = model("deepseek-v4-pro", "deepseek");
    const picked = pickSummarizerModel(["deepseek-v4-flash"], active, {
      find: () => undefined,
      getAvailable: () => [model("deepseek-v4-flash", "openrouter")],
    });

    expect(picked).toEqual(model("deepseek-v4-flash", "openrouter"));
  });

  it("falls back to the active model when no candidate is available", () => {
    // Regression: the old implementation iterated modelRegistry.listProviders(),
    // which pi's ModelRegistry facade has never exposed, so this path threw a
    // TypeError inside session_before_compact. The fake registry intentionally
    // exposes only find() and getAvailable().
    const active = model("deepseek-v4-pro", "deepseek");
    const picked = pickSummarizerModel(["deepseek-v4-flash"], active, {
      find: () => undefined,
      getAvailable: () => [],
    });

    expect(picked).toEqual(active);
  });

  it("falls back to the active model when the family has no candidates", () => {
    const active = model("deepseek-flash", "deepseek");
    const picked = pickSummarizerModel([], active, {
      find: () => active,
      getAvailable: () => [active],
    });

    expect(picked).toEqual(active);
  });

  it("returns undefined when there is no candidate and no active model", () => {
    const picked = pickSummarizerModel([], undefined, {
      find: () => undefined,
      getAvailable: () => [],
    });

    expect(picked).toBeUndefined();
  });
});

describe("resolveOpenRouterVendor", () => {
  it("resolves the family vendor", () => {
    expect(resolveOpenRouterVendor({ id: "mimo-v2.6-flash", provider: "openrouter" })).toBe("xiaomi");
    expect(resolveOpenRouterVendor({ id: "deepseek-v4-flash", provider: "openrouter" })).toBe("deepseek");
  });

  it("returns undefined for unknown models", () => {
    expect(resolveOpenRouterVendor({ id: "gpt-4o", provider: "openrouter" })).toBeUndefined();
    expect(resolveOpenRouterVendor(undefined)).toBeUndefined();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Aggregate savings
// ═══════════════════════════════════════════════════════════════════════════

describe("aggregateSavings", () => {
  it("sums USD sessions with their own tiers", () => {
    const result = aggregateSavings([
      { cacheRead: 1_000_000, input: 0, modelId: "deepseek-flash", provider: "deepseek" },
      { cacheRead: 1_000_000, input: 0, modelId: "deepseek-flash", provider: "deepseek" },
    ]);
    expect(result.savedUsd).toBeCloseTo(0.588, 4);
    expect(result.savedCredits).toBe(0);
    expect(result.unpricedSessions).toBe(0);
    expect(result.hasUsdSessions).toBe(true);
    expect(result.hasCreditSessions).toBe(false);
  });

  it("prices unlisted USD sessions from persisted pi metadata", () => {
    const result = aggregateSavings([
      {
        cacheRead: 1_000_000,
        input: 0,
        modelId: "mimo-v2.7-flash",
        provider: "xiaomi",
        cost: { input: 0.2, cacheRead: 0.004, output: 0.4 },
      },
    ]);
    expect(result.savedUsd).toBeCloseTo(0.196, 4);
    expect(result.unpricedSessions).toBe(0);
  });

  it("prefers registry prices over persisted metadata", () => {
    const result = aggregateSavings([
      {
        cacheRead: 1_000_000,
        input: 0,
        modelId: "deepseek-flash",
        provider: "deepseek",
        cost: { input: 99, cacheRead: 99, output: 99 },
      },
    ]);
    expect(result.savedUsd).toBeCloseTo(0.294, 4);
  });

  it("sums credit sessions", () => {
    const result = aggregateSavings([
      {
        cacheRead: 1_000_000,
        input: 0,
        modelId: "mimo-v2.6-pro",
        provider: "xiaomi-token-plan-sgp",
      },
    ]);
    expect(result.savedCredits).toBe(297_500_000);
    expect(result.savedUsd).toBe(0);
    expect(result.unpricedSessions).toBe(0);
    expect(result.hasUsdSessions).toBe(false);
    expect(result.hasCreditSessions).toBe(true);
  });

  it("keeps both units when sessions mix", () => {
    const result = aggregateSavings([
      { cacheRead: 1_000_000, input: 0, modelId: "deepseek-flash", provider: "deepseek" },
      {
        cacheRead: 1_000_000,
        input: 0,
        modelId: "mimo-v2.6-flash",
        provider: "xiaomi-token-plan-cn",
      },
    ]);
    expect(result.savedUsd).toBeCloseTo(0.294, 4);
    expect(result.savedCredits).toBe(98_000_000);
    expect(result.unpricedSessions).toBe(0);
    expect(result.hasUsdSessions).toBe(true);
    expect(result.hasCreditSessions).toBe(true);
  });

  it("counts legacy sessions without model or provider as unpriced", () => {
    const result = aggregateSavings([{ cacheRead: 1_000_000, input: 0 }]);
    expect(result.savedUsd).toBe(0);
    expect(result.savedCredits).toBe(0);
    expect(result.unpricedSessions).toBe(1);
    expect(result.hasUsdSessions).toBe(true);
  });

  it("counts unmatched USD model ids as unpriced instead of using flash rates", () => {
    const result = aggregateSavings([
      { cacheRead: 1_000_000, input: 0, modelId: "deepseek-chat", provider: "deepseek" },
    ]);
    expect(result.savedUsd).toBe(0);
    expect(result.unpricedSessions).toBe(1);
  });

  it("counts token-plan sessions without a credit tier as unpriced", () => {
    const missingModel = aggregateSavings([
      { cacheRead: 1_000_000, input: 0, provider: "xiaomi-token-plan-ams" },
    ]);
    expect(missingModel.savedUsd).toBe(0);
    expect(missingModel.savedCredits).toBe(0);
    expect(missingModel.unpricedSessions).toBe(1);
    expect(missingModel.hasCreditSessions).toBe(true);

    const noCreditTier = aggregateSavings([
      {
        cacheRead: 1_000_000,
        input: 0,
        modelId: "mimo-v2.6-pro-ultraspeed",
        provider: "xiaomi-token-plan-sgp",
      },
    ]);
    expect(noCreditTier.savedCredits).toBe(0);
    expect(noCreditTier.unpricedSessions).toBe(1);
  });

  it("returns zeros for an empty list", () => {
    expect(aggregateSavings([])).toEqual({
      savedUsd: 0,
      savedCredits: 0,
      unpricedSessions: 0,
      hasUsdSessions: false,
      hasCreditSessions: false,
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Overlay savings formatting
// ═══════════════════════════════════════════════════════════════════════════

describe("formatSessionSavings", () => {
  const flash = {
    cacheHitPerM: 0.006,
    cacheMissPerM: 0.30,
    outputPerM: 1.20,
  };
  const flashCredits = {
    cacheHitPerToken: 2,
    cacheMissPerToken: 100,
    outputPerToken: 200,
  };

  it("formats USD savings from the resolved tier", () => {
    expect(
      formatSessionSavings(
        { cacheRead: 1_000_000, input: 0 },
        { pricing: flash, unit: "usd" },
      ),
    ).toBe("$0.29");
  });

  it("shows unavailable when USD pricing is missing", () => {
    expect(
      formatSessionSavings({ cacheRead: 1_000_000, input: 0 }, { unit: "usd" }),
    ).toBe("unavailable");
  });

  it("formats credit savings from the credit tier", () => {
    expect(
      formatSessionSavings(
        { cacheRead: 1_000_000, input: 0 },
        { creditTier: flashCredits, unit: "credits" },
      ),
    ).toBe("98M credits");
  });

  it("shows unavailable when credit pricing is missing", () => {
    expect(
      formatSessionSavings(
        { cacheRead: 1_000_000, input: 0 },
        { unit: "credits" },
      ),
    ).toBe("unavailable");
  });
});

describe("formatAggregateSavings", () => {
  const agg = (overrides: Partial<Parameters<typeof formatAggregateSavings>[0]>) => ({
    savedUsd: 0,
    savedCredits: 0,
    unpricedSessions: 0,
    hasUsdSessions: false,
    hasCreditSessions: false,
    ...overrides,
  });

  it("formats priced USD only", () => {
    expect(formatAggregateSavings(agg({ savedUsd: 0.42, hasUsdSessions: true }))).toBe(
      "$0.42",
    );
  });

  it("shows unavailable for unpriced USD only", () => {
    expect(
      formatAggregateSavings(agg({ unpricedSessions: 1, hasUsdSessions: true })),
    ).toBe("unavailable (1 unpriced)");
  });

  it("formats mixed USD and credits", () => {
    expect(
      formatAggregateSavings(
        agg({
          savedUsd: 0.42,
          savedCredits: 98_000_000,
          hasUsdSessions: true,
          hasCreditSessions: true,
        }),
      ),
    ).toBe("$0.42 + 98M credits");
  });

  it("formats credit-only aggregates including zero savings", () => {
    expect(
      formatAggregateSavings(
        agg({ savedCredits: 98_000_000, hasCreditSessions: true }),
      ),
    ).toBe("98M credits");
    expect(formatAggregateSavings(agg({ hasCreditSessions: true }))).toBe(
      "0 credits",
    );
  });

  it("appends unpriced session count to priced savings", () => {
    expect(
      formatAggregateSavings(
        agg({
          savedCredits: 98_000_000,
          unpricedSessions: 1,
          hasCreditSessions: true,
        }),
      ),
    ).toBe("98M credits + 1 unpriced");
  });

  it("returns null when there are no sessions or savings", () => {
    expect(formatAggregateSavings(agg({}))).toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Registry sanity
// ═══════════════════════════════════════════════════════════════════════════

describe("CACHE_FAMILIES", () => {
  it("registers deepseek and mimo exactly once", () => {
    const ids = CACHE_FAMILIES.map((f) => f.id);
    expect(ids).toEqual(["deepseek", "mimo"]);
  });

  it("every family has at least one summarizer candidate and a vendor", () => {
    for (const family of CACHE_FAMILIES) {
      expect(family.summarizerModels.length).toBeGreaterThan(0);
      expect(family.openRouterVendor.length).toBeGreaterThan(0);
    }
  });
});
