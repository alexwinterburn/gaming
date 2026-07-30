import { describe, expect, it } from "vitest";
import {
  DEFAULT_RATING_CONFIG,
  applyMatch,
  benchmarkTarget,
  computeTrend,
  confidenceFrom,
  initialState,
  normaliseBenchmarks,
  performanceScore,
  resolveConfig,
  tierFor,
  tierProgress,
  updateBenchmarks,
  type MatchInput,
  type RatingState,
} from "@/lib/skill/engine";

const config = DEFAULT_RATING_CONFIG;

function match(stats: Record<string, number>, won = true): MatchInput {
  return { stats, won, playedAt: new Date("2026-01-01T12:00:00Z") };
}

/** Plays a run of identical matches to establish a stable benchmark. */
function establish(state: RatingState, stats: Record<string, number>, count: number, won = true) {
  let current = state;
  for (let i = 0; i < count; i += 1) {
    current = applyMatch(current, match(stats, won), config).after;
  }
  return current;
}

describe("tiers", () => {
  it("maps ratings to tiers at the documented thresholds", () => {
    expect(tierFor(800)).toBe("BRONZE");
    expect(tierFor(1000)).toBe("SILVER");
    expect(tierFor(1150)).toBe("GOLD");
    expect(tierFor(1250)).toBe("PLATINUM");
    expect(tierFor(1400)).toBe("DIAMOND");
    expect(tierFor(1700)).toBe("ELITE");
  });

  it("reports progress toward the next tier", () => {
    const progress = tierProgress(1175);
    expect(progress.tier).toBe("GOLD");
    expect(progress.next).toBe("PLATINUM");
    expect(progress.pct).toBeCloseTo(0.5, 1);
  });

  it("has no next tier at the top", () => {
    expect(tierProgress(2000).next).toBeNull();
  });
});

describe("confidence", () => {
  it("starts low and rises with matches", () => {
    const cold = confidenceFrom(350, 0, config);
    const warm = confidenceFrom(120, 20, config);
    expect(cold).toBeLessThan(0.2);
    expect(warm).toBeGreaterThan(0.7);
  });

  it("stays within 0..1", () => {
    expect(confidenceFrom(0, 1000, config)).toBeLessThanOrEqual(1);
    expect(confidenceFrom(9999, 0, config)).toBeGreaterThanOrEqual(0);
  });
});

describe("updateBenchmarks", () => {
  it("records a distribution for every reported stat", () => {
    const benchmarks = updateBenchmarks({}, { kills: 20, deaths: 10, damage: 3000 }, config);
    expect(benchmarks.kills.mean).toBe(20);
    expect(benchmarks.kills.samples).toBe(1);
    expect(benchmarks.damage.mean).toBe(3000);
  });

  it("tracks stats the rating config does not weight", () => {
    // A challenge can set an objective on any stat the title reports, so the
    // distribution has to exist even when the rating ignores it.
    const benchmarks = updateBenchmarks({}, { objectives: 4 }, config);
    expect(benchmarks.objectives).toBeDefined();
  });

  it("accumulates across matches", () => {
    let benchmarks = updateBenchmarks({}, { kills: 10 }, config);
    for (let i = 0; i < 9; i += 1) {
      benchmarks = updateBenchmarks(benchmarks, { kills: 20 }, config);
    }
    expect(benchmarks.kills.samples).toBe(10);
    expect(benchmarks.kills.mean).toBeGreaterThan(15);
  });
});

describe("normaliseBenchmarks", () => {
  it("upgrades the legacy mean/samples shape", () => {
    const upgraded = normaliseBenchmarks({ kills: { mean: 20, samples: 12 } });
    expect(upgraded.kills.mean).toBe(20);
    expect(upgraded.kills.samples).toBe(12);
    expect(upgraded.kills.variance).toBeGreaterThan(0);
    expect(upgraded.kills.ceiling).toBe(20);
  });

  it("passes a full distribution through unchanged", () => {
    const dist = { mean: 20, variance: 9, samples: 5, ceiling: 26, trend: 1, shape: "normal" as const };
    expect(normaliseBenchmarks({ kills: dist }).kills).toEqual(dist);
  });

  it("ignores malformed entries", () => {
    expect(normaliseBenchmarks({ kills: null, deaths: "x", damage: { samples: 3 } })).toEqual({});
    expect(normaliseBenchmarks(null)).toEqual({});
  });
});

describe("performanceScore", () => {
  it("scores every stat at par when there is no history", () => {
    // With no benchmarks the stat component must be exactly par — the only
    // signal a first match carries is the win/loss, weighted by outcomeWeight.
    const statsOnly = resolveConfig({ ...config, outcomeWeight: 0 });
    const { score } = performanceScore(match({ kills: 20, deaths: 10 }, false), {}, statsOnly);
    expect(score).toBeCloseTo(0.5, 4);
  });

  it("lets only the outcome move a first match", () => {
    const won = performanceScore(match({ kills: 20, deaths: 10 }, true), {}, config).score;
    const lost = performanceScore(match({ kills: 20, deaths: 10 }, false), {}, config).score;
    // 0.5 par on stats, plus/minus the full outcome weight.
    expect(won).toBeCloseTo(0.5 * (1 - config.outcomeWeight) + config.outcomeWeight, 4);
    expect(lost).toBeCloseTo(0.5 * (1 - config.outcomeWeight), 4);
  });

  it("scores above par for an above-benchmark game", () => {
    const established = establish(initialState(config), { kills: 15, deaths: 10 }, 12);
    const { score } = performanceScore(
      match({ kills: 25, deaths: 8 }, true),
      established.benchmarks,
      config,
    );
    expect(score).toBeGreaterThan(0.6);
  });

  it("scores below par for a below-benchmark game", () => {
    const established = establish(initialState(config), { kills: 15, deaths: 10 }, 12);
    const { score } = performanceScore(
      match({ kills: 5, deaths: 18 }, false),
      established.benchmarks,
      config,
    );
    expect(score).toBeLessThan(0.4);
  });

  it("treats deaths as inverse", () => {
    const established = establish(initialState(config), { kills: 15, deaths: 10 }, 12);
    const fewer = performanceScore(match({ kills: 15, deaths: 4 }), established.benchmarks, config);
    const more = performanceScore(match({ kills: 15, deaths: 20 }), established.benchmarks, config);
    expect(fewer.score).toBeGreaterThan(more.score);
  });
});

describe("applyMatch", () => {
  it("moves the rating up on a strong game", () => {
    const established = establish(initialState(config), { kills: 15, deaths: 10 }, 12);
    const update = applyMatch(established, match({ kills: 30, deaths: 5 }, true), config);
    expect(update.delta).toBeGreaterThan(0);
    expect(update.after.rating).toBeGreaterThan(update.before.rating);
  });

  it("moves the rating down on a weak game", () => {
    const established = establish(initialState(config), { kills: 15, deaths: 10 }, 12);
    const update = applyMatch(established, match({ kills: 2, deaths: 20 }, false), config);
    expect(update.delta).toBeLessThan(0);
  });

  it("moves further at high uncertainty than at low", () => {
    // Isolate deviation: identical benchmarks and rating, different certainty.
    const established = establish(initialState(config), { kills: 15, deaths: 10 }, 15);
    const uncertain: RatingState = { ...established, deviation: config.maxDeviation };
    const certain: RatingState = { ...established, deviation: config.minDeviation };

    const uncertainMove = Math.abs(
      applyMatch(uncertain, match({ kills: 30, deaths: 3 }), config).delta,
    );
    const certainMove = Math.abs(
      applyMatch(certain, match({ kills: 30, deaths: 3 }), config).delta,
    );
    expect(uncertainMove).toBeGreaterThan(certainMove);
  });

  it("cannot demonstrate outperformance on a first match", () => {
    // Nothing to compare against yet, so the stat component is par by
    // construction and the move is bounded by the outcome weight alone.
    const fresh = initialState(config);
    const update = applyMatch(fresh, match({ kills: 40, deaths: 1 }, true), config);
    expect(Math.abs(update.delta)).toBeLessThan(config.kFactor * 0.3);
  });

  it("never lets a rating go below the floor", () => {
    let state = initialState(config);
    for (let i = 0; i < 200; i += 1) {
      state = applyMatch(state, match({ kills: 0, deaths: 30 }, false), config).after;
    }
    expect(state.rating).toBeGreaterThanOrEqual(100);
  });

  it("raises confidence as matches accumulate", () => {
    const fresh = initialState(config);
    const seasoned = establish(fresh, { kills: 15, deaths: 10 }, 20);
    expect(seasoned.confidence).toBeGreaterThan(fresh.confidence);
    expect(seasoned.matchesRated).toBe(20);
  });

  it("produces a human-readable explanation with every change", () => {
    const established = establish(initialState(config), { kills: 15, deaths: 10 }, 12);
    const update = applyMatch(established, match({ kills: 28, deaths: 6 }, true), config);

    expect(update.summary).toBeTruthy();
    expect(update.summary.length).toBeGreaterThan(20);
    expect(update.reasons.length).toBeGreaterThan(0);
    expect(update.reasons.every((r) => r.text.length > 5)).toBe(true);
    // The outcome line is always present so a player can see what a win is worth.
    expect(update.reasons.some((r) => r.code === "outcome")).toBe(true);
  });

  it("keeps the win/loss contribution proportional to outcomeWeight", () => {
    const zeroOutcome = resolveConfig({ ...config, outcomeWeight: 0 });
    const established = establish(initialState(zeroOutcome), { kills: 15, deaths: 10 }, 12);

    const wonUpdate = applyMatch(established, match({ kills: 15, deaths: 10 }, true), zeroOutcome);
    const lostUpdate = applyMatch(established, match({ kills: 15, deaths: 10 }, false), zeroOutcome);
    // With outcome weight at zero, winning and losing the same statline should
    // produce the same rating movement.
    expect(wonUpdate.delta).toBeCloseTo(lostUpdate.delta, 4);
  });
});

describe("benchmarkTarget", () => {
  it("returns null without enough history", () => {
    const one = updateBenchmarks({}, { kills: 20 }, config);
    expect(benchmarkTarget(one, "kills", 1.2, 0.5)).toBeNull();
  });

  it("scales the target by the multiplier", () => {
    const established = establish(initialState(config), { kills: 20, deaths: 10 }, 15);
    const par = benchmarkTarget(established.benchmarks, "kills", 1.0, 0.9)!;
    const stretch = benchmarkTarget(established.benchmarks, "kills", 1.3, 0.9)!;
    expect(stretch).toBeGreaterThan(par);
  });

  it("damps the ask when confidence is low", () => {
    const established = establish(initialState(config), { kills: 20, deaths: 10 }, 15);
    const confident = benchmarkTarget(established.benchmarks, "kills", 1.5, 1.0)!;
    const unsure = benchmarkTarget(established.benchmarks, "kills", 1.5, 0.1)!;
    expect(unsure).toBeLessThan(confident);
  });

  it("inverts for lower-is-better stats", () => {
    const established = establish(initialState(config), { kills: 20, deaths: 10 }, 15);
    const target = benchmarkTarget(established.benchmarks, "deaths", 1.25, 0.9, true)!;
    expect(target).toBeLessThan(established.benchmarks.deaths.mean);
  });
});

describe("computeTrend", () => {
  it("sums the trailing window", () => {
    expect(computeTrend([10, -5, 8])).toBe(13);
  });

  it("respects the window size", () => {
    expect(computeTrend([10, 10, 10, 10, 10], 3)).toBe(30);
  });

  it("returns zero for no history", () => {
    expect(computeTrend([])).toBe(0);
  });
});
