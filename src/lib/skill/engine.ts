import type { SkillTier } from "@prisma/client";
import { clamp } from "../utils";
import type { NormalisedStats } from "../connectors/types";
import {
  EMPTY_DISTRIBUTION,
  directionFor,
  observe,
  shapeFor,
  stdDev,
  type StatDistribution,
} from "./stats";

/**
 * Skill Rating engine.
 *
 * The problem this solves is not "who is the best player" — it is "what should
 * *this* player have to do to earn a prize". So the rating is deliberately
 * built around three quantities:
 *
 *   rating      1000-anchored scalar, comparable within a title.
 *   deviation   Glicko-style uncertainty. High deviation = we don't know you
 *               yet, so ratings move fast and benchmarks stay conservative.
 *   confidence  0..1 view of deviation, exposed to the UI and used to gate
 *               access to high-value challenges.
 *
 * Each rated match produces a *performance score* in [0, 1] by comparing the
 * player's stats against their own rolling benchmarks, weighted per title. That
 * score is then run through a Glicko-flavoured update. Comparing a player to
 * their own history rather than to a global ladder is what makes the benchmark
 * challenge format fair across wildly different skill levels.
 *
 * Every constant here is overridable per game via `Game.ratingConfig`.
 */

export type RatingConfig = {
  /** Relative weight of each stat in the performance score. */
  statWeights: Record<string, number>;
  /** Stats where lower is better (e.g. deaths, placement). */
  inverseStats: string[];
  /** How much a win/loss contributes on top of raw stats, 0..1. */
  outcomeWeight: number;
  /** Max rating movement for a single match at full uncertainty. */
  kFactor: number;
  /** Starting rating for a new account. */
  baseRating: number;
  /** Initial and floor/ceiling rating deviation. */
  initialDeviation: number;
  minDeviation: number;
  maxDeviation: number;
  /** How quickly deviation shrinks per rated match. */
  deviationDecay: number;
  /** Matches before we consider a rating "established". */
  establishedMatches: number;
  /** Exponential moving-average factor for benchmark stats. */
  benchmarkAlpha: number;
};

export const DEFAULT_RATING_CONFIG: RatingConfig = {
  statWeights: { kills: 1, deaths: 0.8, assists: 0.4, damage: 0.7, kd: 1.2, headshotPct: 0.5 },
  inverseStats: ["deaths", "placement"],
  outcomeWeight: 0.25,
  kFactor: 96,
  baseRating: 1000,
  initialDeviation: 350,
  minDeviation: 45,
  maxDeviation: 350,
  deviationDecay: 0.88,
  establishedMatches: 12,
  benchmarkAlpha: 0.18,
};

export function resolveConfig(raw: unknown): RatingConfig {
  if (!raw || typeof raw !== "object") return DEFAULT_RATING_CONFIG;
  const partial = raw as Partial<RatingConfig>;
  return {
    ...DEFAULT_RATING_CONFIG,
    ...partial,
    statWeights: { ...DEFAULT_RATING_CONFIG.statWeights, ...(partial.statWeights ?? {}) },
    inverseStats: partial.inverseStats ?? DEFAULT_RATING_CONFIG.inverseStats,
  };
}

/**
 * Per-stat distributions for one player on one title.
 *
 * This is the raw material the house model prices against, so it carries far
 * more than a mean: spread, sample count, a decayed high-water mark that
 * resists sandbagging, and the distribution shape to fit.
 */
export type BenchmarkStats = Record<string, StatDistribution>;

/**
 * Upgrades the legacy `{ mean, samples }` shape written before the
 * distribution model landed. Old rows keep working; their variance is seeded
 * from a conservative coefficient of variation until real observations arrive.
 */
export function normaliseBenchmarks(raw: unknown): BenchmarkStats {
  if (!raw || typeof raw !== "object") return {};
  const out: BenchmarkStats = {};

  for (const [stat, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const v = value as Partial<StatDistribution> & { mean?: number; samples?: number };
    if (typeof v.mean !== "number" || !Number.isFinite(v.mean)) continue;

    const samples = typeof v.samples === "number" ? v.samples : 0;
    out[stat] = {
      mean: v.mean,
      variance:
        typeof v.variance === "number" && Number.isFinite(v.variance)
          ? v.variance
          : Math.pow(v.mean * 0.35, 2),
      samples,
      ceiling: typeof v.ceiling === "number" ? v.ceiling : v.mean,
      trend: typeof v.trend === "number" ? v.trend : 0,
      shape: v.shape === "normal" || v.shape === "lognormal" ? v.shape : shapeFor(stat),
    };
  }
  return out;
}

export type RatingState = {
  rating: number;
  deviation: number;
  confidence: number;
  matchesRated: number;
  benchmarks: BenchmarkStats;
  volatility: number;
};

export type MatchInput = {
  stats: NormalisedStats;
  won: boolean;
  placement?: number | null;
  playedAt: Date;
};

export type RatingReason = {
  /** Machine key, e.g. "stat.kills". */
  code: string;
  /** Human-readable line rendered directly in the UI. */
  text: string;
  /** Signed contribution to the rating delta, in rating points. */
  impact: number;
};

export type RatingUpdate = {
  before: RatingState;
  after: RatingState;
  delta: number;
  performance: number;
  expected: number;
  reasons: RatingReason[];
  summary: string;
};

export function initialState(config: RatingConfig): RatingState {
  return {
    rating: config.baseRating,
    deviation: config.initialDeviation,
    confidence: confidenceFrom(config.initialDeviation, 0, config),
    matchesRated: 0,
    benchmarks: {},
    volatility: 0.06,
  };
}

/**
 * Confidence blends two independent signals: how tight the rating estimate is
 * (deviation) and how much evidence we have (sample count). A player can have
 * a low-deviation rating from 3 very consistent games and still not be trusted
 * with a high-stakes challenge.
 */
export function confidenceFrom(deviation: number, matches: number, config: RatingConfig): number {
  const spread = config.maxDeviation - config.minDeviation;
  const deviationScore = spread <= 0 ? 1 : 1 - (deviation - config.minDeviation) / spread;
  const sampleScore = Math.min(1, matches / config.establishedMatches);
  return Number(clamp(0.55 * deviationScore + 0.45 * sampleScore, 0, 1).toFixed(4));
}

const TIER_THRESHOLDS: [SkillTier, number][] = [
  ["ELITE", 1600],
  ["DIAMOND", 1400],
  ["PLATINUM", 1250],
  ["GOLD", 1100],
  ["SILVER", 950],
  ["BRONZE", 0],
];

export function tierFor(rating: number): SkillTier {
  for (const [tier, floor] of TIER_THRESHOLDS) {
    if (rating >= floor) return tier;
  }
  return "BRONZE";
}

export function tierProgress(rating: number): { tier: SkillTier; next: SkillTier | null; pct: number } {
  const idx = TIER_THRESHOLDS.findIndex(([, floor]) => rating >= floor);
  const [tier, floor] = TIER_THRESHOLDS[idx];
  const above = idx > 0 ? TIER_THRESHOLDS[idx - 1] : null;
  if (!above) return { tier, next: null, pct: 1 };
  const pct = clamp((rating - floor) / (above[1] - floor), 0, 1);
  return { tier, next: above[0], pct };
}

/**
 * Scores a single stat against the player's own benchmark.
 * Returns 0.5 for "exactly at your average", scaling out to 0..1.
 */
function scoreStat(
  key: string,
  value: number,
  benchmark: StatDistribution | undefined,
  config: RatingConfig,
): number {
  if (!benchmark || benchmark.samples < 2 || benchmark.mean === 0) {
    // No history yet — treat as par so the first games don't swing wildly.
    return 0.5;
  }
  const inverse = config.inverseStats.includes(key);

  // Score in units of the player's own spread rather than raw ratio. A player
  // who is consistent should be rewarded more for the same absolute overshoot
  // than a volatile one, because for them it is genuinely harder to reach.
  const sd = stdDev(benchmark);
  if (sd > 1e-9) {
    const z = (value - benchmark.mean) / sd;
    const signed = inverse ? -z : z;
    return clamp(1 / (1 + Math.exp(-1.1 * signed)), 0, 1);
  }

  const ratio = inverse ? benchmark.mean / Math.max(value, 0.01) : value / benchmark.mean;
  return clamp(1 / (1 + Math.exp(-2.2 * (ratio - 1))), 0, 1);
}

/**
 * Combines per-stat scores and the win/loss outcome into one performance
 * number in [0, 1].
 */
export function performanceScore(
  match: MatchInput,
  benchmarks: BenchmarkStats,
  config: RatingConfig,
): {
  score: number;
  perStat: Record<
    string,
    { value: number; benchmark: number | null; score: number; weight: number; sd: number }
  >;
} {
  const perStat: Record<
    string,
    { value: number; benchmark: number | null; score: number; weight: number; sd: number }
  > = {};
  let weighted = 0;
  let totalWeight = 0;

  for (const [key, weight] of Object.entries(config.statWeights)) {
    const value = match.stats[key];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    const benchmark = benchmarks[key];
    const score = scoreStat(key, value, benchmark, config);
    perStat[key] = {
      value,
      benchmark: benchmark?.mean ?? null,
      score,
      weight,
      sd: benchmark ? stdDev(benchmark) : 0,
    };
    weighted += score * weight;
    totalWeight += weight;
  }

  const statScore = totalWeight > 0 ? weighted / totalWeight : 0.5;
  const outcomeScore = match.won ? 1 : 0;
  const score = clamp(
    statScore * (1 - config.outcomeWeight) + outcomeScore * config.outcomeWeight,
    0,
    1,
  );

  return { score, perStat };
}

/**
 * Folds a match into the player's per-stat distributions.
 *
 * Tracks every stat the title reports, not just the weighted ones, because a
 * challenge may set an objective on a stat that carries no rating weight.
 */
export function updateBenchmarks(
  benchmarks: BenchmarkStats,
  stats: NormalisedStats,
  config: RatingConfig,
): BenchmarkStats {
  const next: BenchmarkStats = { ...benchmarks };
  const keys = new Set([...Object.keys(config.statWeights), ...Object.keys(stats)]);

  for (const key of keys) {
    const value = stats[key];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    const prior = next[key] ?? { ...EMPTY_DISTRIBUTION, shape: shapeFor(key) };
    next[key] = observe(prior, value, { alpha: config.benchmarkAlpha, stat: key });
  }
  return next;
}

/**
 * Applies one rated match.
 *
 * The core update is Glicko-flavoured: `delta = K * g(RD) * (performance - expected)`
 * where the expected score is derived from the player's current rating relative
 * to the title's anchor. Above-anchor players must outperform their own
 * benchmark by more to gain the same points.
 */
export function applyMatch(
  state: RatingState,
  match: MatchInput,
  config: RatingConfig,
): RatingUpdate {
  const { score: performance, perStat } = performanceScore(match, state.benchmarks, config);

  // Expected performance from current rating, anchored at the base rating.
  const expected = clamp(1 / (1 + Math.pow(10, (config.baseRating - state.rating) / 400)), 0.05, 0.95);

  // Uncertainty multiplier: wide deviation -> large moves.
  const g = state.deviation / config.maxDeviation;
  const rawDelta = config.kFactor * (0.35 + 0.65 * g) * (performance - expected);
  const delta = Number(rawDelta.toFixed(2));

  const nextRating = Math.max(100, Number((state.rating + delta).toFixed(2)));
  const nextDeviation = clamp(
    state.deviation * config.deviationDecay + Math.abs(delta) * 0.35,
    config.minDeviation,
    config.maxDeviation,
  );
  const nextMatches = state.matchesRated + 1;

  const after: RatingState = {
    rating: nextRating,
    deviation: Number(nextDeviation.toFixed(2)),
    confidence: confidenceFrom(nextDeviation, nextMatches, config),
    matchesRated: nextMatches,
    benchmarks: updateBenchmarks(state.benchmarks, match.stats, config),
    volatility: Number(
      clamp(state.volatility * 0.9 + (Math.abs(delta) / config.kFactor) * 0.1, 0.01, 0.5).toFixed(4),
    ),
  };

  const reasons = explain(perStat, match, performance, expected, delta, config);

  return {
    before: state,
    after,
    delta,
    performance: Number(performance.toFixed(4)),
    expected: Number(expected.toFixed(4)),
    reasons,
    summary: summarise(delta, performance, expected, reasons),
  };
}

const STAT_LABELS: Record<string, string> = {
  kills: "kills",
  deaths: "deaths",
  assists: "assists",
  damage: "damage",
  kd: "K/D",
  headshotPct: "headshot rate",
  accuracy: "accuracy",
  score: "score",
  objectives: "objectives",
  survivalSeconds: "survival time",
  placement: "placement",
};

/**
 * Turns the numeric update into lines a player will actually read.
 * This is a product requirement, not a debugging aid: unexplained rating
 * movement is the fastest way to lose a competitive player's trust.
 */
function explain(
  perStat: Record<
    string,
    { value: number; benchmark: number | null; score: number; weight: number; sd: number }
  >,
  match: MatchInput,
  performance: number,
  expected: number,
  delta: number,
  config: RatingConfig,
): RatingReason[] {
  const reasons: RatingReason[] = [];
  const totalWeight = Object.values(perStat).reduce((a, s) => a + s.weight, 0) || 1;

  const ranked = Object.entries(perStat)
    .map(([key, s]) => ({ key, ...s, influence: (s.score - 0.5) * s.weight }))
    .sort((a, b) => Math.abs(b.influence) - Math.abs(a.influence));

  for (const stat of ranked.slice(0, 3)) {
    if (stat.benchmark === null) {
      reasons.push({
        code: `stat.${stat.key}`,
        text: `First reading for ${STAT_LABELS[stat.key] ?? stat.key} — building your benchmark.`,
        impact: 0,
      });
      continue;
    }
    const inverse = config.inverseStats.includes(stat.key);
    const diff = stat.benchmark === 0 ? 0 : (stat.value - stat.benchmark) / stat.benchmark;
    const better = inverse ? diff < 0 : diff > 0;
    const magnitude = Math.abs(diff);
    if (magnitude < 0.03) {
      reasons.push({
        code: `stat.${stat.key}`,
        text: `${cap(STAT_LABELS[stat.key] ?? stat.key)} was right on your benchmark.`,
        impact: 0,
      });
      continue;
    }
    const impact = Number(((stat.influence / totalWeight) * Math.abs(delta) * 2).toFixed(1));
    reasons.push({
      code: `stat.${stat.key}`,
      text: `${better ? "Beat" : "Missed"} your ${STAT_LABELS[stat.key] ?? stat.key} benchmark by ${Math.round(magnitude * 100)}% (${fmt(stat.value)} vs ${fmt(stat.benchmark)}).`,
      impact: better ? Math.abs(impact) : -Math.abs(impact),
    });
  }

  reasons.push({
    code: "outcome",
    text: match.won
      ? `Match won — worth ${Math.round(config.outcomeWeight * 100)}% of your performance score.`
      : `Match lost — outcome carries ${Math.round(config.outcomeWeight * 100)}% of your score.`,
    impact: Number((config.kFactor * config.outcomeWeight * (match.won ? 0.4 : -0.4)).toFixed(1)),
  });

  if (performance > expected + 0.15) {
    reasons.push({
      code: "expectation",
      text: `You performed well above what your current rating predicted.`,
      impact: 0,
    });
  } else if (performance < expected - 0.15) {
    reasons.push({
      code: "expectation",
      text: `You performed below what your current rating predicted.`,
      impact: 0,
    });
  }

  return reasons;
}

function summarise(delta: number, performance: number, expected: number, reasons: RatingReason[]): string {
  const direction = delta > 0.5 ? "gained" : delta < -0.5 ? "lost" : "held";
  const points = Math.abs(Math.round(delta));
  const headline = reasons.find((r) => r.impact !== 0)?.text ?? "Performance was in line with your benchmark.";
  if (direction === "held") return `Rating held steady. ${headline}`;
  return `You ${direction} ${points} rating point${points === 1 ? "" : "s"}. ${headline}`;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function fmt(n: number): string {
  if (n < 1 && n > 0) return n.toFixed(2);
  if (n >= 1000) return Math.round(n).toLocaleString("en-US");
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/**
 * Rating trend over a trailing window of rating events.
 * Positive means improving. Used for the sparkline and the "form" badge.
 */
export function computeTrend(deltas: number[], window = 10): number {
  if (deltas.length === 0) return 0;
  const slice = deltas.slice(0, window);
  return Number(slice.reduce((a, b) => a + b, 0).toFixed(2));
}

/**
 * Multiplier-style target: "beat your average by 15%".
 *
 * Retained for challenges authored against a difficulty multiplier rather than
 * a hit rate. Probability-calibrated targets — the ones the house model prices
 * — go through `resolveTargetForProbability` in `./house` instead.
 *
 * Confidence damping pulls the ask toward the mean for players we don't know
 * well, and the effective mean leans on the demonstrated ceiling so recent
 * underperformance cannot buy an easy target.
 */
export function benchmarkTarget(
  benchmarks: BenchmarkStats,
  stat: string,
  multiplier: number,
  confidence: number,
  inverse = false,
): number | null {
  const b = benchmarks[stat];
  if (!b || b.samples < 2) return null;

  const anchor = inverse ? b.mean : effectiveMeanOf(b);
  const damped = 1 + (multiplier - 1) * (0.55 + 0.45 * confidence);
  const target = inverse ? anchor / damped : anchor * damped;
  return Number(target.toFixed(2));
}

/** Local wrapper so engine consumers don't need to import the stats module. */
function effectiveMeanOf(dist: StatDistribution): number {
  if (dist.samples < 3 || dist.ceiling <= 0) return dist.mean;
  const gap = (dist.ceiling - dist.mean) / Math.max(dist.ceiling, 1e-9);
  const pull = clamp(gap, 0, 0.6) * 0.5;
  return dist.mean * (1 - pull) + dist.ceiling * pull;
}

export { directionFor, type StatDistribution };
