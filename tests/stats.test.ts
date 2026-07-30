import { describe, expect, it } from "vitest";
import {
  EMPTY_DISTRIBUTION,
  effectiveMean,
  normalCdf,
  normalQuantile,
  observe,
  shrink,
  stdDev,
  targetForProbability,
  volatility,
  winProbability,
  type StatDistribution,
} from "@/lib/skill/stats";

/** Builds a distribution by replaying observations, as the real path does. */
function fromValues(values: number[], stat = "kills"): StatDistribution {
  return values.reduce(
    (dist, value) => observe(dist, value, { stat }),
    { ...EMPTY_DISTRIBUTION },
  );
}

describe("normal distribution primitives", () => {
  it("normalCdf matches known values", () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 5);
    expect(normalCdf(1)).toBeCloseTo(0.8413, 3);
    expect(normalCdf(-1)).toBeCloseTo(0.1587, 3);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3);
  });

  it("normalQuantile inverts normalCdf", () => {
    for (const p of [0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95, 0.99]) {
      expect(normalCdf(normalQuantile(p))).toBeCloseTo(p, 4);
    }
  });

  it("normalQuantile matches published critical values", () => {
    expect(normalQuantile(0.975)).toBeCloseTo(1.95996, 4);
    expect(normalQuantile(0.5)).toBeCloseTo(0, 6);
    expect(normalQuantile(0.05)).toBeCloseTo(-1.64485, 4);
  });
});

describe("observe", () => {
  it("seeds mean from the first observation", () => {
    const dist = observe({ ...EMPTY_DISTRIBUTION }, 20, { stat: "kills" });
    expect(dist.mean).toBe(20);
    expect(dist.samples).toBe(1);
    expect(dist.ceiling).toBe(20);
    // A single point carries no spread information, so we seed a wide prior.
    expect(stdDev(dist)).toBeGreaterThan(0);
  });

  it("converges toward the true mean", () => {
    const dist = fromValues(Array.from({ length: 40 }, () => 15));
    expect(dist.mean).toBeCloseTo(15, 1);
    expect(stdDev(dist)).toBeLessThan(1);
  });

  it("tracks spread for a volatile player", () => {
    const steady = fromValues([15, 15, 16, 14, 15, 15, 16, 14, 15, 15]);
    const swingy = fromValues([2, 28, 3, 30, 1, 27, 4, 26, 2, 29]);
    expect(volatility(swingy)).toBeGreaterThan(volatility(steady));
  });

  it("weights recent matches more heavily", () => {
    const improving = fromValues([5, 5, 5, 5, 5, 20, 20, 20, 20, 20]);
    // The unweighted mean is 12.5; recency weighting should sit above it.
    expect(improving.mean).toBeGreaterThan(12.5);
  });

  it("ignores non-finite and negative values", () => {
    const dist = fromValues([10, 10, 10]);
    expect(observe(dist, Number.NaN).mean).toBe(dist.mean);
    expect(observe(dist, -5).samples).toBe(dist.samples);
  });
});

describe("winProbability", () => {
  it("is ~0.5 at the mean of a symmetric fit", () => {
    const dist: StatDistribution = {
      mean: 20,
      variance: 25,
      samples: 20,
      ceiling: 20,
      trend: 0,
      shape: "normal",
    };
    expect(winProbability(dist, 20, "higher")).toBeCloseTo(0.5, 2);
  });

  it("falls as the target rises", () => {
    const dist = fromValues([18, 20, 22, 19, 21, 20, 23, 17, 20, 21]);
    const easy = winProbability(dist, 15, "higher");
    const par = winProbability(dist, 20, "higher");
    const hard = winProbability(dist, 30, "higher");
    expect(easy).toBeGreaterThan(par);
    expect(par).toBeGreaterThan(hard);
  });

  it("inverts for lower-is-better stats", () => {
    const deaths = fromValues([10, 12, 11, 9, 10, 11, 10, 12], "deaths");
    // Fewer deaths is better: a low target should be hard, a high one easy.
    expect(winProbability(deaths, 6, "lower")).toBeLessThan(0.5);
    expect(winProbability(deaths, 16, "lower")).toBeGreaterThan(0.5);
  });

  it("never returns absolute certainty", () => {
    const dist = fromValues([20, 20, 20, 20, 20, 20]);
    expect(winProbability(dist, 1, "higher")).toBeLessThanOrEqual(0.995);
    expect(winProbability(dist, 10_000, "higher")).toBeGreaterThanOrEqual(0.005);
  });

  it("returns 0.5 with no history rather than guessing", () => {
    expect(winProbability({ ...EMPTY_DISTRIBUTION }, 10)).toBe(0.5);
  });
});

describe("targetForProbability", () => {
  it("round-trips against winProbability", () => {
    const dist = fromValues([18, 22, 20, 25, 19, 21, 23, 17, 20, 24, 22, 19]);
    for (const p of [0.15, 0.25, 0.35, 0.5]) {
      const target = targetForProbability(dist, p, "higher");
      expect(winProbability(dist, target, "higher")).toBeCloseTo(p, 2);
    }
  });

  it("produces harder targets for lower requested hit rates", () => {
    const dist = fromValues([18, 22, 20, 25, 19, 21, 23, 17, 20, 24]);
    const soft = targetForProbability(dist, 0.5, "higher");
    const hard = targetForProbability(dist, 0.15, "higher");
    expect(hard).toBeGreaterThan(soft);
  });

  it("gives a volatile player a further-out target for the same hit rate", () => {
    const steady = fromValues([20, 20, 21, 19, 20, 20, 21, 19, 20, 20]);
    const swingy = fromValues([8, 32, 10, 30, 12, 28, 9, 31, 11, 29]);
    // Same average, very different spread — the volatile player's 25th
    // percentile sits much higher, and the target must reflect that.
    expect(targetForProbability(swingy, 0.25, "higher")).toBeGreaterThan(
      targetForProbability(steady, 0.25, "higher"),
    );
  });

  it("inverts correctly for lower-is-better stats", () => {
    const deaths = fromValues([10, 12, 11, 9, 10, 11, 10, 12, 11, 10], "deaths");
    const target = targetForProbability(deaths, 0.25, "lower");
    expect(target).toBeLessThan(deaths.mean);
    expect(winProbability(deaths, target, "lower")).toBeCloseTo(0.25, 2);
  });
});

describe("effectiveMean — sandbagging resistance", () => {
  it("leaves an honest player's mean essentially alone", () => {
    const honest = fromValues([20, 21, 19, 20, 22, 20, 19, 21, 20, 20]);
    expect(effectiveMean(honest)).toBeCloseTo(honest.mean, 0);
  });

  it("pulls toward the proven ceiling when recent form collapses", () => {
    // Ten strong games, then five deliberately thrown ones.
    const sandbagged = fromValues([30, 32, 28, 31, 29, 30, 33, 29, 31, 30, 2, 1, 3, 2, 1]);
    expect(effectiveMean(sandbagged)).toBeGreaterThan(sandbagged.mean);
    expect(sandbagged.ceiling).toBeGreaterThan(25);
  });

  it("makes throwing games a poor strategy for winning a challenge", () => {
    const honest = fromValues([30, 32, 28, 31, 29, 30, 33, 29, 31, 30]);
    const sandbagged = fromValues([30, 32, 28, 31, 29, 30, 33, 29, 31, 30, 2, 1, 3, 2, 1]);

    const honestTarget = targetForProbability(
      { ...honest, mean: effectiveMean(honest) },
      0.25,
      "higher",
    );
    const sandbaggedTarget = targetForProbability(
      { ...sandbagged, mean: effectiveMean(sandbagged) },
      0.25,
      "higher",
    );

    // Throwing five games should not buy a materially easier target. Some
    // reduction is legitimate — form genuinely can decline — but nothing like
    // the drop a naive rolling mean would hand out.
    const naiveTarget = targetForProbability(sandbagged, 0.25, "higher");
    expect(sandbaggedTarget).toBeGreaterThan(naiveTarget);
    expect(sandbaggedTarget).toBeGreaterThan(honestTarget * 0.5);
  });
});

describe("shrink — low-sample protection", () => {
  const prior = { mean: 15, variance: 25 };

  it("pulls a thin history hard toward the prior", () => {
    const thin = fromValues([40, 38]);
    const shrunk = shrink(thin, prior, 6);
    expect(shrunk.mean).toBeLessThan(thin.mean);
    expect(shrunk.mean).toBeGreaterThan(prior.mean);
  });

  it("barely moves an established player", () => {
    const established = fromValues(Array.from({ length: 60 }, (_, i) => 30 + (i % 5)));
    const shrunk = shrink(established, prior, 6);
    expect(Math.abs(shrunk.mean - established.mean)).toBeLessThan(established.mean * 0.12);
  });

  it("widens variance when the player disagrees with the prior", () => {
    const thin = fromValues([40, 38]);
    expect(shrink(thin, prior, 6).variance).toBeGreaterThan(thin.variance);
  });

  it("stops two lucky games producing an unwinnable target", () => {
    const lucky = fromValues([45, 42]);
    const raw = targetForProbability(lucky, 0.25, "higher");
    const shrunkTarget = targetForProbability(shrink(lucky, prior, 6), 0.25, "higher");
    expect(shrunkTarget).toBeLessThan(raw);
  });

  it("stops two bad games producing a free win", () => {
    const unlucky = fromValues([3, 2]);
    const raw = targetForProbability(unlucky, 0.25, "higher");
    const shrunkTarget = targetForProbability(shrink(unlucky, prior, 6), 0.25, "higher");
    expect(shrunkTarget).toBeGreaterThan(raw);
  });
});
