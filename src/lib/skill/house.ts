import { ZERO, applyBps, type Cents } from "../money";
import {
  directionFor,
  effectiveMean,
  shrink,
  stdDev,
  targetForProbability,
  volatility,
  winProbability,
  type Direction,
  type StatDistribution,
} from "./stats";

/**
 * The house model.
 *
 * This is the commercial core of the product. A benchmark challenge is a bet
 * the platform takes against a player's own historical distribution, so the
 * only defensible way to price one is to know the probability that the player
 * hits the target — and then set entry fee and prize so that probability leaves
 * a positive expected margin.
 *
 * The chain is:
 *
 *   imported match history
 *     -> per-stat distribution  (mean, variance, ceiling, trend)
 *     -> shrink toward population prior  (low-sample protection)
 *     -> effective mean  (anti-sandbagging: blend toward proven ceiling)
 *     -> target = quantile at the house's chosen hit rate
 *     -> win probability -> expected payout -> margin
 *
 * Two properties matter more than anything else here:
 *
 *   1. The player must have a *real* chance. A target nobody hits is a scam,
 *      and it also kills retention. Targets are bounded to a sane hit-rate band.
 *   2. The house must not be able to lose money in expectation by accident.
 *      `priceChallenge` and `validateChallengeEconomics` make a negative-margin
 *      configuration something you have to deliberately override, not something
 *      you can ship by typo.
 */

/* -------------------------------------------------------------- Tunables */

export type HouseConfig = {
  /** Target gross margin on a benchmark challenge, in basis points. */
  targetMarginBps: number;
  /** Hit rate is clamped into this band regardless of what the margin implies. */
  minWinProbability: number;
  maxWinProbability: number;
  /**
   * How correlated stats are within a single match. Kills and damage move
   * together; treating multi-objective challenges as independent badly
   * understates the joint hit rate and prices them far too generously.
   */
  statCorrelation: number;
  /** Empirical-Bayes prior weight, in equivalent matches. */
  priorStrength: number;
  /** Minimum verified matches before a player can be given a paid target. */
  minSamplesForPaidTarget: number;
  /**
   * Confidence damping. Targets for players we barely know are pulled toward
   * the middle of the band, in both directions.
   */
  confidenceDamping: number;
};

export const DEFAULT_HOUSE_CONFIG: HouseConfig = {
  targetMarginBps: 2_000, // 20% expected gross margin
  minWinProbability: 0.12,
  maxWinProbability: 0.55,
  statCorrelation: 0.45,
  priorStrength: 6,
  minSamplesForPaidTarget: 5,
  confidenceDamping: 0.45,
};

export function resolveHouseConfig(raw: unknown): HouseConfig {
  if (!raw || typeof raw !== "object") return DEFAULT_HOUSE_CONFIG;
  return { ...DEFAULT_HOUSE_CONFIG, ...(raw as Partial<HouseConfig>) };
}

/* ------------------------------------------------------------- Economics */

export type Economics = {
  entryFeeCents: number;
  prizeCents: number;
  /** Probability the player hits every required objective. */
  winProbability: number;
  /** p * prize — what we expect to pay out per entry. */
  expectedPayoutCents: number;
  /** entry - expected payout. Negative means the house loses in expectation. */
  expectedMarginCents: number;
  /** Margin as a share of the entry fee, in basis points. */
  marginBps: number;
  /** The win probability at which the house breaks even: entry / prize. */
  breakEvenProbability: number;
  /** Expected value to the player per entry. Negative is normal and disclosed. */
  playerEvCents: number;
  /** Prize as a multiple of entry — the number players actually compare. */
  payoutMultiple: number;
  viable: boolean;
};

/**
 * Expected-value maths for one entry.
 *
 * Deliberately computed in floating point and rounded at the end: this is a
 * forecast, not a ledger posting. Nothing here moves money.
 */
export function economicsFor(params: {
  entryFeeCents: number;
  prizeCents: number;
  winProbability: number;
}): Economics {
  const { entryFeeCents, prizeCents } = params;
  const p = Math.min(Math.max(params.winProbability, 0), 1);

  const expectedPayout = p * prizeCents;
  const expectedMargin = entryFeeCents - expectedPayout;

  return {
    entryFeeCents,
    prizeCents,
    winProbability: Number(p.toFixed(4)),
    expectedPayoutCents: Math.round(expectedPayout),
    expectedMarginCents: Math.round(expectedMargin),
    marginBps: entryFeeCents > 0 ? Math.round((expectedMargin / entryFeeCents) * 10_000) : 0,
    breakEvenProbability: prizeCents > 0 ? Number((entryFeeCents / prizeCents).toFixed(4)) : 0,
    playerEvCents: Math.round(expectedPayout - entryFeeCents),
    payoutMultiple: entryFeeCents > 0 ? Number((prizeCents / entryFeeCents).toFixed(2)) : 0,
    viable: entryFeeCents === 0 || expectedMargin > 0,
  };
}

/**
 * The win probability that produces a given margin at a given price.
 * p* = (entry * (1 - margin)) / prize
 */
export function probabilityForMargin(
  entryFeeCents: number,
  prizeCents: number,
  marginBps: number,
): number {
  if (prizeCents <= 0) return 0;
  return Math.max(0, (entryFeeCents * (1 - marginBps / 10_000)) / prizeCents);
}

/* ---------------------------------------------------------------- Priors */

/**
 * Population priors per stat.
 *
 * Used to shrink low-sample players. In production these are recomputed
 * nightly per (game, stat) from the whole player base; the constants here are
 * the cold-start fallback and the shape the loader must return.
 */
export type StatPrior = { mean: number; variance: number };
export type PriorTable = Record<string, StatPrior>;

export function priorFromSamples(values: number[]): StatPrior | null {
  const clean = values.filter((v) => Number.isFinite(v) && v >= 0);
  if (clean.length < 3) return null;
  const mean = clean.reduce((a, b) => a + b, 0) / clean.length;
  const variance = clean.reduce((a, b) => a + (b - mean) ** 2, 0) / clean.length;
  return { mean, variance: Math.max(variance, (mean * 0.25) ** 2) };
}

/** Falls back to a wide prior derived from the player's own mean. */
function fallbackPrior(dist: StatDistribution): StatPrior {
  const mean = dist.mean > 0 ? dist.mean : 1;
  return { mean, variance: Math.pow(mean * 0.45, 2) };
}

/* ---------------------------------------------------------- Target model */

export type TargetBasis = {
  stat: string;
  direction: Direction;
  /** Raw recency-weighted mean from the player's history. */
  rawMean: number;
  /** After shrinkage and anti-sandbagging blending — what the target is built on. */
  effectiveMean: number;
  stdDev: number;
  samples: number;
  /** Demonstrated best, used to resist sandbagging. */
  ceiling: number;
  /** 0..1 — how much we trust this estimate. */
  confidence: number;
  /** Whether the ceiling blend measurably moved the target. */
  sandbagAdjusted: boolean;
};

export type ResolvedTarget = {
  stat: string;
  direction: Direction;
  /** The number the player must hit. */
  target: number;
  /** Modelled probability they hit it in one match. */
  winProbability: number;
  /** Where the target sits in their own distribution. */
  percentile: number;
  /** Target expressed as a multiple of their effective mean, for display. */
  multipleOfMean: number;
  basis: TargetBasis;
  /** Why this number, in plain English. */
  explanation: string;
};

/**
 * Confidence in a distribution: sample count and stability, combined.
 * A player with 30 wildly inconsistent games is less predictable than one with
 * 12 steady ones, and the model should say so.
 */
export function distributionConfidence(dist: StatDistribution): number {
  if (dist.samples === 0) return 0;
  const sampleScore = Math.min(1, dist.samples / 15);
  const cv = volatility(dist);
  // CV of 0.25 is a very consistent player; 0.9+ is a coin flip.
  const stabilityScore = Math.max(0, 1 - Math.min(cv, 1.0) / 0.9);
  return Number((0.6 * sampleScore + 0.4 * stabilityScore).toFixed(4));
}

/**
 * Builds a concrete target for one stat at a chosen hit rate.
 *
 * `desiredProbability` is the house's lever. Everything else — shrinkage,
 * sandbag resistance, confidence damping — exists to make the resulting number
 * both fair and hard to manipulate.
 */
export function resolveTargetForProbability(params: {
  stat: string;
  dist: StatDistribution;
  desiredProbability: number;
  prior?: StatPrior;
  config?: HouseConfig;
}): ResolvedTarget {
  const config = params.config ?? DEFAULT_HOUSE_CONFIG;
  const direction = directionFor(params.stat);
  const prior = params.prior ?? fallbackPrior(params.dist);

  // 1. Shrink toward the population prior. Low-sample players get pulled in.
  const shrunk = shrink(params.dist, prior, config.priorStrength);

  // 2. Anti-sandbagging: lean toward demonstrated ceiling when recent form is
  //    suspiciously far below what this player has already proven.
  const anchored = effectiveMean(shrunk, direction);
  const sandbagAdjusted = Math.abs(anchored - shrunk.mean) / Math.max(shrunk.mean, 1e-9) > 0.02;

  const basisDist: StatDistribution = { ...shrunk, mean: anchored };
  const confidence = distributionConfidence(params.dist);

  // 3. Damp the ask toward an even-money target when confidence is low, so a
  //    thin history can neither hand out a free win nor an impossible one.
  const damped =
    0.5 + (params.desiredProbability - 0.5) * (1 - config.confidenceDamping * (1 - confidence));

  const bounded = Math.min(
    Math.max(damped, config.minWinProbability),
    config.maxWinProbability,
  );

  const target = targetForProbability(basisDist, bounded, direction);
  const rounded = roundTarget(params.stat, target);
  // Recompute against the rounded number so the quoted probability is the
  // probability of the target we actually show the player.
  const actualProbability = winProbability(basisDist, rounded, direction);

  return {
    stat: params.stat,
    direction,
    target: rounded,
    winProbability: Number(actualProbability.toFixed(4)),
    percentile: Number((1 - actualProbability).toFixed(4)),
    multipleOfMean: anchored > 0 ? Number((rounded / anchored).toFixed(3)) : 1,
    basis: {
      stat: params.stat,
      direction,
      rawMean: Number(params.dist.mean.toFixed(3)),
      effectiveMean: Number(anchored.toFixed(3)),
      stdDev: Number(stdDev(basisDist).toFixed(3)),
      samples: params.dist.samples,
      ceiling: Number(params.dist.ceiling.toFixed(3)),
      confidence,
      sandbagAdjusted,
    },
    explanation: explainTarget(params.stat, rounded, anchored, actualProbability, direction, {
      lowSample: params.dist.samples < config.minSamplesForPaidTarget,
      sandbagAdjusted,
    }),
  };
}

/** Rounds a target to a value that reads naturally for the stat. */
function roundTarget(stat: string, value: number): number {
  if (stat === "headshotPct" || stat === "accuracy" || stat === "winRate") {
    return Number(Math.min(value, 0.95).toFixed(3));
  }
  if (stat === "kd") return Number(value.toFixed(2));
  if (stat === "survivalSeconds") return Math.round(value / 5) * 5;
  if (stat === "damage" || stat === "score") return Math.round(value / 10) * 10;
  if (stat === "placement") return Math.max(1, Math.round(value));
  return Math.max(0, Math.round(value));
}

const STAT_WORDS: Record<string, string> = {
  kills: "kills",
  deaths: "deaths",
  assists: "assists",
  kd: "K/D",
  damage: "damage",
  headshotPct: "headshot rate",
  accuracy: "accuracy",
  score: "score",
  objectives: "objectives",
  survivalSeconds: "survival time",
  placement: "placement",
};

function explainTarget(
  stat: string,
  target: number,
  mean: number,
  probability: number,
  direction: Direction,
  flags: { lowSample: boolean; sandbagAdjusted: boolean },
): string {
  const word = STAT_WORDS[stat] ?? stat;
  const deltaPct = mean > 0 ? Math.abs((target - mean) / mean) * 100 : 0;
  const above = direction === "higher" ? target > mean : target < mean;

  const parts = [
    `Target set at ${formatFor(stat, target)} ${word} — ${Math.round(deltaPct)}% ${above ? "beyond" : "inside"} your recent average of ${formatFor(stat, mean)}.`,
    `Based on your history you hit this in roughly ${Math.round(probability * 100)}% of matches.`,
  ];

  if (flags.sandbagAdjusted) {
    parts.push("Adjusted toward your proven best, since your recent games sit well below it.");
  }
  if (flags.lowSample) {
    parts.push("We don't have much history from you yet, so this target is pulled toward the middle.");
  }

  return parts.join(" ");
}

function formatFor(stat: string, value: number): string {
  if (stat === "headshotPct" || stat === "accuracy" || stat === "winRate") {
    return `${Math.round(value * 100)}%`;
  }
  if (stat === "kd") return value.toFixed(2);
  if (stat === "survivalSeconds") return `${Math.floor(value / 60)}m ${Math.round(value % 60)}s`;
  if (stat === "placement") return `#${Math.round(value)}`;
  return Math.round(value).toLocaleString("en-US");
}

/* ------------------------------------------------- Multi-stat challenges */

/**
 * Joint probability of hitting every objective in one match.
 *
 * Independence is the wrong assumption — a big-damage game is usually also a
 * high-kill game — and assuming it would price multi-objective challenges far
 * too generously. Interpolates between the independent product (ρ=0) and the
 * weakest single objective (ρ=1).
 */
export function jointProbability(probabilities: number[], correlation: number): number {
  const ps = probabilities.filter((p) => Number.isFinite(p));
  if (ps.length === 0) return 0;
  if (ps.length === 1) return ps[0];

  const rho = Math.min(Math.max(correlation, 0), 1);
  const independent = ps.reduce((a, b) => a * b, 1);
  const perfectlyCorrelated = Math.min(...ps);

  // Geometric interpolation keeps the result inside [independent, min].
  return Number(
    (Math.pow(perfectlyCorrelated, rho) * Math.pow(independent, 1 - rho)).toFixed(4),
  );
}

/* --------------------------------------------------------------- Pricing */

export type PricedChallenge = {
  targets: ResolvedTarget[];
  jointWinProbability: number;
  economics: Economics;
  /** Prize that would hit the configured margin exactly, at this hit rate. */
  suggestedPrizeCents: number;
  warnings: string[];
};

/**
 * Prices a challenge for one player.
 *
 * Given the player's distributions and the challenge's price, works out the
 * targets that deliver the house's margin, then reports the resulting
 * economics so an operator can see exactly what they are shipping.
 */
export function priceChallenge(params: {
  objectives: { stat: string; weight?: number }[];
  distributions: Record<string, StatDistribution>;
  priors?: PriorTable;
  entryFeeCents: number;
  prizeCents: number;
  config?: HouseConfig;
}): PricedChallenge {
  const config = params.config ?? DEFAULT_HOUSE_CONFIG;
  const warnings: string[] = [];

  // The joint hit rate we want across all objectives.
  const desiredJoint =
    params.entryFeeCents > 0 && params.prizeCents > 0
      ? probabilityForMargin(params.entryFeeCents, params.prizeCents, config.targetMarginBps)
      : 0.35; // free challenges: aim for a reasonable, motivating hit rate

  const n = Math.max(params.objectives.length, 1);
  // Invert the correlation blend to get the per-objective probability that
  // composes to the desired joint rate.
  const perObjective = perObjectiveProbability(desiredJoint, n, config.statCorrelation);

  const targets = params.objectives.map((objective) => {
    const dist = params.distributions[objective.stat];
    if (!dist || dist.samples === 0) {
      warnings.push(`No verified history for "${objective.stat}" — target cannot be set.`);
    }
    return resolveTargetForProbability({
      stat: objective.stat,
      dist: dist ?? { mean: 0, variance: 0, samples: 0, ceiling: 0, trend: 0, shape: "lognormal" },
      desiredProbability: perObjective,
      prior: params.priors?.[objective.stat],
      config,
    });
  });

  const joint = jointProbability(
    targets.map((t) => t.winProbability),
    config.statCorrelation,
  );

  const economics = economicsFor({
    entryFeeCents: params.entryFeeCents,
    prizeCents: params.prizeCents,
    winProbability: joint,
  });

  const suggestedPrizeCents =
    joint > 0
      ? Math.round((params.entryFeeCents * (1 - config.targetMarginBps / 10_000)) / joint)
      : params.prizeCents;

  if (!economics.viable) {
    warnings.push(
      `Negative expected margin: at a ${Math.round(joint * 100)}% hit rate this pays out more than it takes in. Prize should be at or below ${(suggestedPrizeCents / 100).toFixed(2)}.`,
    );
  }
  if (joint < config.minWinProbability + 0.01) {
    warnings.push(
      `Hit rate of ${Math.round(joint * 100)}% is at the floor — this will feel unwinnable and hurt retention.`,
    );
  }
  if (joint > config.maxWinProbability - 0.01) {
    warnings.push(`Hit rate of ${Math.round(joint * 100)}% is at the ceiling — margin is thin.`);
  }
  if (targets.some((t) => t.basis.samples < config.minSamplesForPaidTarget)) {
    warnings.push(
      `Some targets are based on fewer than ${config.minSamplesForPaidTarget} verified matches and are heavily damped.`,
    );
  }

  return { targets, jointWinProbability: joint, economics, suggestedPrizeCents, warnings };
}

/**
 * Inverts `jointProbability` for n equal objectives.
 *
 *   joint = min^ρ * (∏p)^(1-ρ)  →  with all p equal:
 *   joint = p^ρ * p^(n(1-ρ)) = p^(ρ + n(1-ρ))
 *   p = joint^(1 / (ρ + n(1-ρ)))
 */
export function perObjectiveProbability(joint: number, n: number, correlation: number): number {
  if (n <= 1) return joint;
  const rho = Math.min(Math.max(correlation, 0), 1);
  const exponent = rho + n * (1 - rho);
  return Math.pow(Math.min(Math.max(joint, 1e-6), 0.999), 1 / exponent);
}

/**
 * Portfolio view: expected margin across every open entry.
 *
 * A single benchmark challenge is a bet; a book of thousands is a business.
 * This is what an operator actually watches — variance shrinks with volume, and
 * this reports both the expectation and the spread.
 */
export function portfolioExposure(
  entries: { entryFeeCents: number; prizeCents: number; winProbability: number }[],
): {
  entries: number;
  totalEntryCents: number;
  maxLiabilityCents: number;
  expectedPayoutCents: number;
  expectedMarginCents: number;
  marginBps: number;
  /** Standard deviation of total payout — the variance the house is carrying. */
  payoutStdDevCents: number;
  /** Payout at roughly the 95th percentile of bad luck. */
  payoutP95Cents: number;
} {
  let totalEntry = 0;
  let maxLiability = 0;
  let expectedPayout = 0;
  let variance = 0;

  for (const e of entries) {
    const p = Math.min(Math.max(e.winProbability, 0), 1);
    totalEntry += e.entryFeeCents;
    maxLiability += e.prizeCents;
    expectedPayout += p * e.prizeCents;
    // Each entry is a Bernoulli payout: Var = p(1-p) * prize^2.
    variance += p * (1 - p) * e.prizeCents * e.prizeCents;
  }

  const sd = Math.sqrt(variance);
  const expectedMargin = totalEntry - expectedPayout;

  return {
    entries: entries.length,
    totalEntryCents: Math.round(totalEntry),
    maxLiabilityCents: Math.round(maxLiability),
    expectedPayoutCents: Math.round(expectedPayout),
    expectedMarginCents: Math.round(expectedMargin),
    marginBps: totalEntry > 0 ? Math.round((expectedMargin / totalEntry) * 10_000) : 0,
    payoutStdDevCents: Math.round(sd),
    payoutP95Cents: Math.round(expectedPayout + 1.645 * sd),
  };
}

/** Guard rail used when an operator publishes a challenge. */
export function validateChallengeEconomics(params: {
  entryFeeCents: Cents;
  prizeCents: Cents;
  rakeBps: number;
  expectedWinProbability: number;
  config?: HouseConfig;
}): { ok: boolean; errors: string[]; warnings: string[]; economics: Economics } {
  const config = params.config ?? DEFAULT_HOUSE_CONFIG;
  const errors: string[] = [];
  const warnings: string[] = [];

  const economics = economicsFor({
    entryFeeCents: Number(params.entryFeeCents),
    prizeCents: Number(params.prizeCents),
    winProbability: params.expectedWinProbability,
  });

  if (params.entryFeeCents > ZERO && !economics.viable) {
    errors.push(
      `This challenge loses money in expectation: expected payout ${(economics.expectedPayoutCents / 100).toFixed(2)} against a ${(Number(params.entryFeeCents) / 100).toFixed(2)} entry.`,
    );
  }
  if (params.entryFeeCents > ZERO && economics.marginBps < config.targetMarginBps / 2) {
    warnings.push(
      `Margin of ${(economics.marginBps / 100).toFixed(1)}% is below half the ${(config.targetMarginBps / 100).toFixed(0)}% target.`,
    );
  }
  if (economics.payoutMultiple > 0 && economics.payoutMultiple < 1.5) {
    warnings.push("Payout multiple under 1.5× is unlikely to attract entries.");
  }

  // The rake is taken from the entry pool at settlement, so a prize funded
  // entirely from entries can never exceed the post-rake pool.
  const netPool = params.entryFeeCents - applyBps(params.entryFeeCents, params.rakeBps);
  if (params.entryFeeCents > ZERO && params.prizeCents > netPool) {
    warnings.push(
      "Prize exceeds the post-rake entry pool for a single entrant — the platform funds the difference and carries the variance.",
    );
  }

  return { ok: errors.length === 0, errors, warnings, economics };
}
