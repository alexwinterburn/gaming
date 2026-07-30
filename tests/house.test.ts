import { describe, expect, it } from "vitest";
import {
  DEFAULT_HOUSE_CONFIG,
  distributionConfidence,
  economicsFor,
  jointProbability,
  perObjectiveProbability,
  portfolioExposure,
  priceChallenge,
  probabilityForMargin,
  resolveTargetForProbability,
  validateChallengeEconomics,
} from "@/lib/skill/house";
import { EMPTY_DISTRIBUTION, observe, type StatDistribution } from "@/lib/skill/stats";

function fromValues(values: number[], stat = "kills"): StatDistribution {
  return values.reduce((d, v) => observe(d, v, { stat }), { ...EMPTY_DISTRIBUTION });
}

const STEADY = fromValues([18, 20, 22, 19, 21, 20, 23, 17, 20, 21, 19, 22, 20, 18, 21]);

describe("economicsFor", () => {
  it("computes expected payout and margin", () => {
    // $5 entry, $20 prize, 20% hit rate -> expect to pay $4, keep $1.
    const e = economicsFor({ entryFeeCents: 500, prizeCents: 2000, winProbability: 0.2 });
    expect(e.expectedPayoutCents).toBe(400);
    expect(e.expectedMarginCents).toBe(100);
    expect(e.marginBps).toBe(2000);
    expect(e.viable).toBe(true);
  });

  it("identifies the break-even hit rate", () => {
    const e = economicsFor({ entryFeeCents: 500, prizeCents: 2000, winProbability: 0.25 });
    expect(e.breakEvenProbability).toBeCloseTo(0.25, 4);
    expect(e.expectedMarginCents).toBe(0);
    expect(e.viable).toBe(false);
  });

  it("flags a configuration that loses money", () => {
    const e = economicsFor({ entryFeeCents: 500, prizeCents: 2000, winProbability: 0.4 });
    expect(e.expectedMarginCents).toBeLessThan(0);
    expect(e.playerEvCents).toBeGreaterThan(0);
    expect(e.viable).toBe(false);
  });

  it("treats free challenges as viable — the platform funds them", () => {
    const e = economicsFor({ entryFeeCents: 0, prizeCents: 500, winProbability: 0.35 });
    expect(e.viable).toBe(true);
  });
});

describe("probabilityForMargin", () => {
  it("inverts economicsFor exactly", () => {
    const entry = 500;
    const prize = 2000;
    for (const marginBps of [0, 1000, 2000, 3500]) {
      const p = probabilityForMargin(entry, prize, marginBps);
      const e = economicsFor({ entryFeeCents: entry, prizeCents: prize, winProbability: p });
      expect(e.marginBps).toBeCloseTo(marginBps, 0);
    }
  });

  it("returns the break-even rate at zero margin", () => {
    expect(probabilityForMargin(500, 2000, 0)).toBeCloseTo(0.25, 6);
  });
});

describe("jointProbability", () => {
  it("returns the single probability for one objective", () => {
    expect(jointProbability([0.3], 0.45)).toBeCloseTo(0.3, 4);
  });

  it("equals the product when stats are independent", () => {
    expect(jointProbability([0.5, 0.5], 0)).toBeCloseTo(0.25, 4);
  });

  it("equals the weakest link when stats are perfectly correlated", () => {
    expect(jointProbability([0.5, 0.3], 1)).toBeCloseTo(0.3, 4);
  });

  it("sits between those bounds at realistic correlation", () => {
    const joint = jointProbability([0.5, 0.4], 0.45);
    expect(joint).toBeGreaterThan(0.5 * 0.4);
    expect(joint).toBeLessThan(0.4);
  });

  it("falls as objectives are added", () => {
    const one = jointProbability([0.4], 0.45);
    const two = jointProbability([0.4, 0.4], 0.45);
    const three = jointProbability([0.4, 0.4, 0.4], 0.45);
    expect(two).toBeLessThan(one);
    expect(three).toBeLessThan(two);
  });
});

describe("perObjectiveProbability", () => {
  it("inverts jointProbability", () => {
    for (const n of [1, 2, 3, 4]) {
      for (const joint of [0.15, 0.25, 0.4]) {
        const per = perObjectiveProbability(joint, n, DEFAULT_HOUSE_CONFIG.statCorrelation);
        const recomposed = jointProbability(
          Array.from({ length: n }, () => per),
          DEFAULT_HOUSE_CONFIG.statCorrelation,
        );
        expect(recomposed).toBeCloseTo(joint, 3);
      }
    }
  });

  it("asks more of each objective as the count grows", () => {
    const two = perObjectiveProbability(0.25, 2, 0.45);
    const four = perObjectiveProbability(0.25, 4, 0.45);
    expect(four).toBeGreaterThan(two);
  });
});

describe("resolveTargetForProbability", () => {
  it("produces a target close to the requested hit rate", () => {
    const resolved = resolveTargetForProbability({
      stat: "kills",
      dist: STEADY,
      desiredProbability: 0.25,
    });
    // Confidence damping intentionally pulls toward 0.5, so allow a band.
    expect(resolved.winProbability).toBeGreaterThan(0.18);
    expect(resolved.winProbability).toBeLessThan(0.45);
    expect(resolved.target).toBeGreaterThan(STEADY.mean);
  });

  it("clamps inside the configured hit-rate band", () => {
    const brutal = resolveTargetForProbability({
      stat: "kills",
      dist: STEADY,
      desiredProbability: 0.001,
    });
    expect(brutal.winProbability).toBeGreaterThanOrEqual(
      DEFAULT_HOUSE_CONFIG.minWinProbability - 0.05,
    );

    const trivial = resolveTargetForProbability({
      stat: "kills",
      dist: STEADY,
      desiredProbability: 0.99,
    });
    expect(trivial.winProbability).toBeLessThanOrEqual(
      DEFAULT_HOUSE_CONFIG.maxWinProbability + 0.05,
    );
  });

  it("damps toward even money when confidence is low", () => {
    const thin = fromValues([20, 21, 19]);
    const thick = fromValues(Array.from({ length: 40 }, (_, i) => 20 + (i % 3)));

    const thinTarget = resolveTargetForProbability({
      stat: "kills",
      dist: thin,
      desiredProbability: 0.2,
    });
    const thickTarget = resolveTargetForProbability({
      stat: "kills",
      dist: thick,
      desiredProbability: 0.2,
    });

    // Thin history gets pulled toward 50/50 rather than being held to the ask.
    expect(thinTarget.winProbability).toBeGreaterThan(thickTarget.winProbability);
  });

  it("reports the basis it used, for auditability", () => {
    const resolved = resolveTargetForProbability({
      stat: "kills",
      dist: STEADY,
      desiredProbability: 0.25,
    });
    expect(resolved.basis.samples).toBe(STEADY.samples);
    expect(resolved.basis.effectiveMean).toBeGreaterThan(0);
    expect(resolved.explanation).toContain("kills");
    expect(resolved.explanation.length).toBeGreaterThan(30);
  });

  it("flags when the sandbag adjustment moved the target", () => {
    const sandbagged = fromValues([30, 32, 28, 31, 29, 30, 33, 29, 31, 30, 2, 1, 3, 2, 1]);
    const resolved = resolveTargetForProbability({
      stat: "kills",
      dist: sandbagged,
      desiredProbability: 0.25,
    });
    expect(resolved.basis.sandbagAdjusted).toBe(true);
  });
});

describe("distributionConfidence", () => {
  it("rises with sample count", () => {
    const few = fromValues([20, 21, 19]);
    const many = fromValues(Array.from({ length: 30 }, (_, i) => 20 + (i % 3)));
    expect(distributionConfidence(many)).toBeGreaterThan(distributionConfidence(few));
  });

  it("penalises inconsistency at equal sample count", () => {
    const steady = fromValues(Array.from({ length: 20 }, () => 20));
    const swingy = fromValues(Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 2 : 38)));
    expect(distributionConfidence(steady)).toBeGreaterThan(distributionConfidence(swingy));
  });
});

describe("priceChallenge", () => {
  const distributions = {
    kills: STEADY,
    damage: fromValues([2800, 3200, 3000, 3400, 2900, 3100, 3300, 2700, 3000, 3150], "damage"),
  };

  it("prices a single-objective challenge into a positive margin", () => {
    const priced = priceChallenge({
      objectives: [{ stat: "kills" }],
      distributions,
      entryFeeCents: 500,
      prizeCents: 2000,
    });
    expect(priced.targets).toHaveLength(1);
    expect(priced.jointWinProbability).toBeGreaterThan(0);
    expect(priced.jointWinProbability).toBeLessThan(1);
    expect(priced.suggestedPrizeCents).toBeGreaterThan(0);
  });

  it("warns when the configuration cannot make money", () => {
    const priced = priceChallenge({
      objectives: [{ stat: "kills" }],
      distributions,
      entryFeeCents: 500,
      // A 20x payout at any plausible hit rate is a giveaway.
      prizeCents: 10_000,
    });
    expect(priced.economics.viable).toBe(false);
    expect(priced.warnings.join(" ")).toMatch(/negative expected margin/i);
  });

  it("warns when history is too thin to price", () => {
    const priced = priceChallenge({
      objectives: [{ stat: "assists" }],
      distributions,
      entryFeeCents: 500,
      prizeCents: 2000,
    });
    expect(priced.warnings.join(" ")).toMatch(/no verified history/i);
  });

  it("suggests a prize that restores the target margin", () => {
    const priced = priceChallenge({
      objectives: [{ stat: "kills" }],
      distributions,
      entryFeeCents: 500,
      prizeCents: 10_000,
    });
    const corrected = economicsFor({
      entryFeeCents: 500,
      prizeCents: priced.suggestedPrizeCents,
      winProbability: priced.jointWinProbability,
    });
    expect(corrected.marginBps).toBeGreaterThanOrEqual(
      DEFAULT_HOUSE_CONFIG.targetMarginBps - 100,
    );
  });
});

describe("portfolioExposure", () => {
  const book = Array.from({ length: 200 }, () => ({
    entryFeeCents: 500,
    prizeCents: 2000,
    winProbability: 0.2,
  }));

  it("reports max liability and expected payout separately", () => {
    const exposure = portfolioExposure(book);
    expect(exposure.maxLiabilityCents).toBe(400_000);
    expect(exposure.expectedPayoutCents).toBe(80_000);
    expect(exposure.totalEntryCents).toBe(100_000);
    expect(exposure.expectedMarginCents).toBe(20_000);
  });

  it("quantifies the variance the house is carrying", () => {
    const exposure = portfolioExposure(book);
    expect(exposure.payoutStdDevCents).toBeGreaterThan(0);
    expect(exposure.payoutP95Cents).toBeGreaterThan(exposure.expectedPayoutCents);
    // Even a bad run should not wipe out a book this size.
    expect(exposure.payoutP95Cents).toBeLessThan(exposure.totalEntryCents);
  });

  it("shows variance shrinking relative to volume", () => {
    const small = portfolioExposure(book.slice(0, 10));
    const large = portfolioExposure(book);
    const smallRatio = small.payoutStdDevCents / Math.max(small.expectedPayoutCents, 1);
    const largeRatio = large.payoutStdDevCents / Math.max(large.expectedPayoutCents, 1);
    expect(largeRatio).toBeLessThan(smallRatio);
  });

  it("handles an empty book", () => {
    const exposure = portfolioExposure([]);
    expect(exposure.entries).toBe(0);
    expect(exposure.marginBps).toBe(0);
  });
});

describe("validateChallengeEconomics", () => {
  it("passes a sanely priced challenge", () => {
    const result = validateChallengeEconomics({
      entryFeeCents: 500n,
      prizeCents: 2000n,
      rakeBps: 1000,
      expectedWinProbability: 0.2,
    });
    expect(result.ok).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it("blocks a challenge that loses money in expectation", () => {
    const result = validateChallengeEconomics({
      entryFeeCents: 500n,
      prizeCents: 5000n,
      rakeBps: 1000,
      expectedWinProbability: 0.3,
    });
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toMatch(/loses money/i);
  });

  it("allows a free challenge with no margin", () => {
    const result = validateChallengeEconomics({
      entryFeeCents: 0n,
      prizeCents: 500n,
      rakeBps: 1000,
      expectedWinProbability: 0.35,
    });
    expect(result.ok).toBe(true);
  });

  it("warns when the prize exceeds the post-rake entry pool", () => {
    const result = validateChallengeEconomics({
      entryFeeCents: 500n,
      prizeCents: 2000n,
      rakeBps: 1000,
      expectedWinProbability: 0.2,
    });
    expect(result.warnings.join(" ")).toMatch(/exceeds the post-rake entry pool/i);
  });
});
