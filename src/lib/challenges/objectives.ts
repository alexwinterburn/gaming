import type { NormalisedStats } from "../connectors/types";
import { benchmarkTarget, type BenchmarkStats } from "../skill/engine";
import {
  DEFAULT_HOUSE_CONFIG,
  jointProbability,
  perObjectiveProbability,
  resolveTargetForProbability,
  type HouseConfig,
  type PriorTable,
  type TargetBasis,
} from "../skill/house";
import { directionFor, winProbability as statWinProbability } from "../skill/stats";

/**
 * Challenge objectives.
 *
 * An objective is one measurable condition on a match. Two flavours:
 *
 *   Absolute     "get 20 kills"          -> { stat: "kills", op: "gte", value: 20 }
 *   Multiplier   "beat your K/D by 15%"  -> { stat: "kd", op: "gte", benchmarkMultiplier: 1.15 }
 *   Calibrated   "a 30% shot at it"      -> { stat: "kd", op: "gte", targetWinProbability: 0.3 }
 *
 * Calibrated objectives are the ones the house model prices. Rather than
 * picking a multiplier and hoping, the challenge declares the hit rate it wants
 * and the engine solves for the number that produces it against *this* player's
 * distribution. That is what lets a Bronze and a Diamond player enter the same
 * challenge for the same prize with genuinely comparable odds — and what makes
 * the platform's expected margin a known quantity rather than a guess.
 */

export type ObjectiveOp = "gte" | "lte" | "gt" | "lt" | "eq";

export type Objective = {
  stat: string;
  op: ObjectiveOp;
  /** Absolute target. Ignored when a benchmark or probability mode is set. */
  value?: number;
  /** Target = player's effective mean for `stat` * this. */
  benchmarkMultiplier?: number;
  /**
   * Probability-calibrated target: solve for the number this player hits with
   * roughly this frequency. The house model's primary lever.
   */
  targetWinProbability?: number;
  label?: string;
  /** Relative weight for scoring partial completion (tournaments). */
  weight?: number;
  /** Objective is informational only and does not gate the win. */
  optional?: boolean;
};

export type ResolvedObjective = Objective & {
  /** The concrete number this player must hit. */
  target: number | null;
  /** Why the target could not be resolved, when null. */
  unresolvedReason?: string;
  inverse: boolean;
  /** Modelled chance this player hits this objective in one match. */
  winProbability?: number;
  /** The numbers the target was derived from — shown to the player on request. */
  basis?: TargetBasis;
  /** Plain-English derivation. */
  explanation?: string;
};

export type ObjectiveOutcome = ResolvedObjective & {
  actual: number | null;
  met: boolean;
  /** 0..1+ progress toward the target. */
  progress: number;
};

export type EvaluationResult = {
  outcomes: ObjectiveOutcome[];
  /** True when every non-optional objective was met. */
  won: boolean;
  /** 0..1 weighted completion, used for tournament leaderboards. */
  score: number;
  /** Objectives that could not be evaluated at all. */
  unresolved: string[];
};

const INVERSE_STATS = new Set(["deaths", "placement"]);
const LOWER_IS_BETTER_LABEL = INVERSE_STATS;

function isInverse(stat: string, op: ObjectiveOp): boolean {
  return INVERSE_STATS.has(stat) || op === "lte" || op === "lt";
}

export function parseObjectives(raw: unknown): Objective[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((o): o is Record<string, unknown> => Boolean(o) && typeof o === "object")
    // Guard before coercing: String(undefined) is the truthy string
    // "undefined", which would otherwise pass the emptiness check below and
    // create an objective on a stat that does not exist.
    .filter((o) => typeof o.stat === "string" && o.stat.trim().length > 0)
    .map((o) => ({
      stat: (o.stat as string).trim(),
      op: (["gte", "lte", "gt", "lt", "eq"].includes(String(o.op)) ? o.op : "gte") as ObjectiveOp,
      value: typeof o.value === "number" ? o.value : undefined,
      benchmarkMultiplier:
        typeof o.benchmarkMultiplier === "number" ? o.benchmarkMultiplier : undefined,
      targetWinProbability:
        typeof o.targetWinProbability === "number" ? o.targetWinProbability : undefined,
      label: typeof o.label === "string" ? o.label : undefined,
      weight: typeof o.weight === "number" ? o.weight : 1,
      optional: o.optional === true,
    }))
    // An objective with no explicit target is valid and means "price me": the
    // house model solves it from the challenge's implied hit rate at entry time.
    .filter((o) => o.stat.length > 0);
}

/**
 * Freezes objectives into concrete targets for one player at entry time.
 *
 * Targets are snapshotted rather than recomputed at settlement: a player must
 * know exactly what they are chasing when they pay the entry fee, and their
 * benchmark will have moved by the time the match is verified.
 */
export function resolveObjectives(
  objectives: Objective[],
  benchmarks: BenchmarkStats,
  confidence: number,
  opts: {
    /** Joint hit rate the house wants across all objectives, if calibrating. */
    desiredJointProbability?: number;
    priors?: PriorTable;
    config?: HouseConfig;
  } = {},
): ResolvedObjective[] {
  const config = opts.config ?? DEFAULT_HOUSE_CONFIG;

  // Objectives that are probability-calibrated share the joint budget; the
  // per-objective rate is whatever composes back to the requested joint rate.
  const calibratedCount = objectives.filter(
    (o) => o.targetWinProbability !== undefined || opts.desiredJointProbability !== undefined,
  ).length;

  return objectives.map((o) => {
    const inverse = isInverse(o.stat, o.op);
    const dist = benchmarks[o.stat];

    // --- Probability-calibrated ------------------------------------------
    const wantsCalibration =
      o.targetWinProbability !== undefined || opts.desiredJointProbability !== undefined;

    if (wantsCalibration) {
      if (!dist || dist.samples < 2) {
        return {
          ...o,
          inverse,
          target: null,
          unresolvedReason: `Not enough verified history for ${statLabel(o.stat)} to set a personal target.`,
        };
      }

      const desired =
        o.targetWinProbability ??
        perObjectiveProbability(
          opts.desiredJointProbability!,
          Math.max(calibratedCount, 1),
          config.statCorrelation,
        );

      const resolved = resolveTargetForProbability({
        stat: o.stat,
        dist,
        desiredProbability: desired,
        prior: opts.priors?.[o.stat],
        config,
      });

      return {
        ...o,
        inverse,
        target: resolved.target,
        winProbability: resolved.winProbability,
        basis: resolved.basis,
        explanation: resolved.explanation,
      };
    }

    // --- Multiplier -------------------------------------------------------
    if (o.benchmarkMultiplier !== undefined) {
      const target = benchmarkTarget(benchmarks, o.stat, o.benchmarkMultiplier, confidence, inverse);
      if (target === null) {
        return {
          ...o,
          inverse,
          target: null,
          unresolvedReason: `Not enough verified history for ${statLabel(o.stat)} to set a personal target.`,
        };
      }
      return {
        ...o,
        inverse,
        target,
        winProbability: dist
          ? Number(statWinProbability(dist, target, directionFor(o.stat)).toFixed(4))
          : undefined,
      };
    }

    // --- Absolute ---------------------------------------------------------
    const target = o.value ?? null;
    return {
      ...o,
      inverse,
      target,
      winProbability:
        dist && target !== null
          ? Number(statWinProbability(dist, target, directionFor(o.stat)).toFixed(4))
          : undefined,
    };
  });
}

/**
 * Joint chance a player clears every required objective in one match.
 * Optional objectives are excluded — they don't gate the win.
 */
export function jointWinProbability(
  resolved: ResolvedObjective[],
  correlation = DEFAULT_HOUSE_CONFIG.statCorrelation,
): number | null {
  const required = resolved.filter((o) => !o.optional && typeof o.winProbability === "number");
  if (required.length === 0) return null;
  return jointProbability(required.map((o) => o.winProbability!), correlation);
}

function compare(op: ObjectiveOp, actual: number, target: number): boolean {
  switch (op) {
    case "gte": return actual >= target;
    case "gt": return actual > target;
    case "lte": return actual <= target;
    case "lt": return actual < target;
    case "eq": return Math.abs(actual - target) < 1e-9;
  }
}

/** Evaluates a player's achieved stats against their frozen targets. */
export function evaluateObjectives(
  resolved: ResolvedObjective[],
  stats: NormalisedStats,
): EvaluationResult {
  const outcomes: ObjectiveOutcome[] = [];
  const unresolved: string[] = [];

  for (const o of resolved) {
    const actual = typeof stats[o.stat] === "number" ? (stats[o.stat] as number) : null;

    if (o.target === null || actual === null) {
      if (o.target === null) unresolved.push(o.stat);
      outcomes.push({ ...o, actual, met: false, progress: 0 });
      continue;
    }

    const met = compare(o.op, actual, o.target);
    // For inverse objectives progress inverts too: half the deaths is 2x progress.
    const progress =
      o.target === 0
        ? met ? 1 : 0
        : o.inverse
          ? Math.max(0, Math.min(2, o.target / Math.max(actual, 0.01)))
          : Math.max(0, Math.min(2, actual / o.target));

    outcomes.push({ ...o, actual, met, progress: Number(progress.toFixed(4)) });
  }

  const required = outcomes.filter((o) => !o.optional);
  const won = required.length > 0 && required.every((o) => o.met);

  const totalWeight = outcomes.reduce((a, o) => a + (o.weight ?? 1), 0) || 1;
  const score =
    outcomes.reduce((a, o) => a + Math.min(1, o.progress) * (o.weight ?? 1), 0) / totalWeight;

  return { outcomes, won, score: Number(score.toFixed(4)), unresolved };
}

const STAT_LABELS: Record<string, string> = {
  kills: "Kills",
  deaths: "Deaths",
  assists: "Assists",
  kd: "K/D ratio",
  damage: "Damage",
  headshotPct: "Headshot %",
  accuracy: "Accuracy",
  score: "Score",
  placement: "Placement",
  survivalSeconds: "Survival time",
  objectives: "Objectives",
  winRate: "Win rate",
};

export function statLabel(stat: string): string {
  return STAT_LABELS[stat] ?? stat;
}

const OP_LABELS: Record<ObjectiveOp, string> = {
  gte: "at least",
  gt: "more than",
  lte: "at most",
  lt: "fewer than",
  eq: "exactly",
};

/** Renders an objective as the sentence shown on a challenge card. */
export function describeObjective(o: Objective | ResolvedObjective): string {
  if (o.label) return o.label;
  const label = statLabel(o.stat);
  const resolved = o as ResolvedObjective;
  const lower = LOWER_IS_BETTER_LABEL.has(o.stat) || o.op === "lte" || o.op === "lt";

  // Price-me objective: before resolution there is no number to show, because
  // the number is different for every player. Say so rather than inventing one.
  if (
    o.value === undefined &&
    o.benchmarkMultiplier === undefined &&
    resolved.target === undefined
  ) {
    return `${label} target set from your own history`;
  }
  if (o.value === undefined && o.benchmarkMultiplier === undefined) {
    if (resolved.target === null) return `${label} — needs more match history`;
    return `${lower ? "At most" : "At least"} ${formatStatValue(o.stat, resolved.target!)} ${label.toLowerCase()}`;
  }

  if (o.benchmarkMultiplier !== undefined) {
    const pct = Math.round(Math.abs(o.benchmarkMultiplier - 1) * 100);
    const direction = o.benchmarkMultiplier >= 1 ? "above" : "below";
    const target = resolved.target !== null && resolved.target !== undefined
      ? ` (${formatStatValue(o.stat, resolved.target)})`
      : "";
    if (pct === 0) return `Match your ${label} benchmark${target}`;
    return `${label} ${pct}% ${direction} your benchmark${target}`;
  }

  return `${label} ${OP_LABELS[o.op]} ${formatStatValue(o.stat, o.value ?? 0)}`;
}

export function formatStatValue(stat: string, value: number): string {
  if (stat === "headshotPct" || stat === "accuracy" || stat === "winRate") {
    return `${Math.round(value * 100)}%`;
  }
  if (stat === "survivalSeconds") {
    const m = Math.floor(value / 60);
    return `${m}m ${Math.round(value % 60)}s`;
  }
  if (stat === "kd") return value.toFixed(2);
  if (stat === "placement") return `#${Math.round(value)}`;
  return Math.round(value).toLocaleString("en-US");
}
