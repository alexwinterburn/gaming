import { describe, expect, it } from "vitest";
import {
  describeObjective,
  evaluateObjectives,
  jointWinProbability,
  parseObjectives,
  resolveObjectives,
  type Objective,
  type ResolvedObjective,
} from "@/lib/challenges/objectives";
import { EMPTY_DISTRIBUTION, observe, type StatDistribution } from "@/lib/skill/stats";
import type { BenchmarkStats } from "@/lib/skill/engine";

function dist(values: number[], stat = "kills"): StatDistribution {
  return values.reduce((d, v) => observe(d, v, { stat }), { ...EMPTY_DISTRIBUTION });
}

const BENCHMARKS: BenchmarkStats = {
  kills: dist([18, 20, 22, 19, 21, 20, 23, 17, 20, 21, 19, 22]),
  deaths: dist([10, 12, 11, 9, 10, 11, 10, 12, 11, 10, 9, 11], "deaths"),
  damage: dist([2800, 3200, 3000, 3400, 2900, 3100, 3300, 2700, 3000, 3150], "damage"),
};

describe("parseObjectives", () => {
  it("accepts an objective with no explicit target as house-priced", () => {
    const parsed = parseObjectives([{ stat: "kills", op: "gte", weight: 1 }]);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].value).toBeUndefined();
    expect(parsed[0].benchmarkMultiplier).toBeUndefined();
  });

  it("keeps absolute, multiplier and calibrated forms", () => {
    const parsed = parseObjectives([
      { stat: "kills", op: "gte", value: 20 },
      { stat: "kd", op: "gte", benchmarkMultiplier: 1.15 },
      { stat: "damage", op: "gte", targetWinProbability: 0.3 },
    ]);
    expect(parsed).toHaveLength(3);
    expect(parsed[0].value).toBe(20);
    expect(parsed[1].benchmarkMultiplier).toBe(1.15);
    expect(parsed[2].targetWinProbability).toBe(0.3);
  });

  it("drops malformed entries", () => {
    expect(parseObjectives([null, "x", { op: "gte" }])).toHaveLength(0);
    expect(parseObjectives("not an array")).toHaveLength(0);
  });

  it("defaults an unknown operator to gte", () => {
    expect(parseObjectives([{ stat: "kills", op: "bogus", value: 5 }])[0].op).toBe("gte");
  });
});

describe("resolveObjectives", () => {
  it("solves a house-priced objective to the requested joint hit rate", () => {
    const resolved = resolveObjectives(
      [{ stat: "kills", op: "gte" }],
      BENCHMARKS,
      0.8,
      { desiredJointProbability: 0.25 },
    );
    expect(resolved[0].target).not.toBeNull();
    expect(resolved[0].winProbability).toBeGreaterThan(0.1);
    expect(resolved[0].winProbability).toBeLessThan(0.5);
    expect(resolved[0].basis).toBeDefined();
    expect(resolved[0].explanation).toBeTruthy();
  });

  it("splits the hit-rate budget across multiple objectives", () => {
    const single = resolveObjectives([{ stat: "kills", op: "gte" }], BENCHMARKS, 0.8, {
      desiredJointProbability: 0.25,
    });
    const pair = resolveObjectives(
      [
        { stat: "kills", op: "gte" },
        { stat: "damage", op: "gte" },
      ],
      BENCHMARKS,
      0.8,
      { desiredJointProbability: 0.25 },
    );

    // Each of two objectives must be individually easier so the joint rate lands
    // in the same place.
    expect(pair[0].winProbability!).toBeGreaterThan(single[0].winProbability!);
    const joint = jointWinProbability(pair)!;
    expect(joint).toBeGreaterThan(0.12);
    expect(joint).toBeLessThan(0.45);
  });

  it("refuses to set a target without enough history", () => {
    const resolved = resolveObjectives(
      [{ stat: "headshotPct", op: "gte" }],
      BENCHMARKS,
      0.8,
      { desiredJointProbability: 0.25 },
    );
    expect(resolved[0].target).toBeNull();
    expect(resolved[0].unresolvedReason).toMatch(/history/i);
  });

  it("still quotes odds for an absolute target", () => {
    const resolved = resolveObjectives([{ stat: "kills", op: "gte", value: 20 }], BENCHMARKS, 0.8);
    expect(resolved[0].target).toBe(20);
    // 20 is right on this player's average, so odds should be near even.
    expect(resolved[0].winProbability).toBeGreaterThan(0.3);
    expect(resolved[0].winProbability).toBeLessThan(0.7);
  });

  it("handles a multiplier objective and quotes its odds", () => {
    const resolved = resolveObjectives(
      [{ stat: "kills", op: "gte", benchmarkMultiplier: 1.3 }],
      BENCHMARKS,
      0.9,
    );
    expect(resolved[0].target!).toBeGreaterThan(20);
    expect(resolved[0].winProbability!).toBeLessThan(0.5);
  });

  it("inverts a lower-is-better objective", () => {
    const resolved = resolveObjectives(
      [{ stat: "deaths", op: "lte" }],
      BENCHMARKS,
      0.8,
      { desiredJointProbability: 0.25 },
    );
    expect(resolved[0].inverse).toBe(true);
    expect(resolved[0].target!).toBeLessThan(BENCHMARKS.deaths.mean);
  });
});

describe("evaluateObjectives", () => {
  const targets: ResolvedObjective[] = [
    { stat: "kills", op: "gte", target: 25, inverse: false, weight: 1 },
    { stat: "deaths", op: "lte", target: 8, inverse: true, weight: 1 },
  ];

  it("wins only when every required objective is met", () => {
    expect(evaluateObjectives(targets, { kills: 26, deaths: 7 }).won).toBe(true);
    expect(evaluateObjectives(targets, { kills: 26, deaths: 9 }).won).toBe(false);
    expect(evaluateObjectives(targets, { kills: 24, deaths: 7 }).won).toBe(false);
  });

  it("treats the boundary as met for gte and lte", () => {
    expect(evaluateObjectives(targets, { kills: 25, deaths: 8 }).won).toBe(true);
  });

  it("ignores optional objectives when deciding the win", () => {
    const withOptional: ResolvedObjective[] = [
      ...targets,
      { stat: "damage", op: "gte", target: 5000, inverse: false, weight: 1, optional: true },
    ];
    const result = evaluateObjectives(withOptional, { kills: 26, deaths: 7, damage: 100 });
    expect(result.won).toBe(true);
  });

  it("computes partial progress for leaderboards", () => {
    const half = evaluateObjectives(targets, { kills: 12, deaths: 16 });
    expect(half.score).toBeGreaterThan(0);
    expect(half.score).toBeLessThan(1);
    expect(half.won).toBe(false);
  });

  it("inverts progress for lower-is-better stats", () => {
    const good = evaluateObjectives([targets[1]], { deaths: 4 });
    const bad = evaluateObjectives([targets[1]], { deaths: 16 });
    expect(good.outcomes[0].progress).toBeGreaterThan(bad.outcomes[0].progress);
  });

  it("reports unresolved objectives instead of silently passing", () => {
    const unresolved: ResolvedObjective[] = [
      { stat: "kills", op: "gte", target: null, inverse: false, weight: 1 },
    ];
    const result = evaluateObjectives(unresolved, { kills: 40 });
    expect(result.won).toBe(false);
    expect(result.unresolved).toContain("kills");
  });

  it("does not award a win when the stat is missing from the match", () => {
    expect(evaluateObjectives(targets, { kills: 30 }).won).toBe(false);
  });

  it("returns not-won for an empty objective list", () => {
    expect(evaluateObjectives([], { kills: 40 }).won).toBe(false);
  });
});

describe("describeObjective", () => {
  it("uses an explicit label when given", () => {
    expect(describeObjective({ stat: "kills", op: "gte", value: 20, label: "Go big" })).toBe("Go big");
  });

  it("describes an absolute target", () => {
    expect(describeObjective({ stat: "kills", op: "gte", value: 20 })).toMatch(/at least 20/i);
  });

  it("describes a multiplier target as a percentage", () => {
    expect(describeObjective({ stat: "kd", op: "gte", benchmarkMultiplier: 1.15 })).toMatch(/15%/);
  });

  it("says the target is personal before it is resolved", () => {
    const objective: Objective = { stat: "kills", op: "gte" };
    expect(describeObjective(objective)).toMatch(/from your own history/i);
  });

  it("shows the concrete number once resolved", () => {
    const resolved: ResolvedObjective = { stat: "kills", op: "gte", target: 26, inverse: false };
    expect(describeObjective(resolved)).toMatch(/26/);
  });
});

describe("jointWinProbability", () => {
  it("returns null when nothing is priced", () => {
    expect(jointWinProbability([{ stat: "kills", op: "gte", target: 20, inverse: false }])).toBeNull();
  });

  it("combines priced objectives", () => {
    const joint = jointWinProbability([
      { stat: "kills", op: "gte", target: 25, inverse: false, winProbability: 0.4 },
      { stat: "damage", op: "gte", target: 3500, inverse: false, winProbability: 0.4 },
    ])!;
    expect(joint).toBeLessThan(0.4);
    expect(joint).toBeGreaterThan(0.16);
  });

  it("excludes optional objectives", () => {
    const joint = jointWinProbability([
      { stat: "kills", op: "gte", target: 25, inverse: false, winProbability: 0.4 },
      { stat: "damage", op: "gte", target: 3500, inverse: false, winProbability: 0.1, optional: true },
    ])!;
    expect(joint).toBeCloseTo(0.4, 3);
  });
});
