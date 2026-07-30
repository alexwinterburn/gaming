import { prisma, type Db } from "../db";
import { portfolioExposure } from "./house";

/**
 * Model calibration.
 *
 * The house model is only worth anything if its probabilities are honest. Every
 * entry freezes the odds we quoted; once it settles we know what actually
 * happened. Comparing the two is how we find out whether the model is
 * systematically too generous (we lose money) or too harsh (players churn).
 *
 * Two views:
 *
 *   Reliability curve  — bucket entries by predicted probability and compare
 *                        the bucket's mean prediction to its realised hit rate.
 *                        A well-calibrated model sits on the diagonal.
 *   Brier score        — single scalar for overall accuracy. Lower is better;
 *                        0.25 is what you get from always predicting 50%.
 */

export type CalibrationBucket = {
  /** Bucket lower bound, e.g. 0.2 for the 20–30% band. */
  from: number;
  to: number;
  entries: number;
  /** Mean probability the model quoted in this bucket. */
  predicted: number;
  /** Share of those entries that actually won. */
  actual: number;
  /** actual - predicted. Positive means the model was too pessimistic. */
  error: number;
};

export type CalibrationReport = {
  entries: number;
  /** Mean predicted probability across all settled entries. */
  meanPredicted: number;
  /** Realised hit rate across all settled entries. */
  meanActual: number;
  /** Mean squared error of the probability forecasts. Lower is better. */
  brierScore: number;
  /**
   * Brier skill score against a naive "always predict the base rate" model.
   * Positive means our model beats that baseline; negative means it is worse
   * than useless and should not be pricing anything.
   */
  skillScore: number;
  buckets: CalibrationBucket[];
  /** Money view: what we expected to pay vs what we actually paid. */
  expectedPayoutCents: number;
  actualPayoutCents: number;
  expectedMarginCents: number;
  actualMarginCents: number;
  /** Where the realised margin landed against expectation, in basis points. */
  marginVarianceBps: number;
  verdict: "well_calibrated" | "too_generous" | "too_harsh" | "insufficient_data";
};

const BUCKET_EDGES = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.75, 1.0];

/**
 * Builds a calibration report over settled entries.
 * Scope to one game to catch a title whose stat distributions we model badly.
 */
export async function getCalibrationReport(
  opts: { gameId?: string; since?: Date; db?: Db } = {},
): Promise<CalibrationReport> {
  const db = opts.db ?? prisma;

  const entries = await db.challengeEntry.findMany({
    where: {
      status: { in: ["WON", "LOST"] },
      modelledWinProbability: { not: null },
      ...(opts.since ? { settledAt: { gte: opts.since } } : {}),
      ...(opts.gameId ? { challenge: { gameId: opts.gameId } } : {}),
    },
    select: {
      status: true,
      modelledWinProbability: true,
      entryFeeCents: true,
      payoutCents: true,
      challenge: { select: { prizeCents: true } },
    },
    take: 20_000,
  });

  if (entries.length < 10) {
    return {
      entries: entries.length,
      meanPredicted: 0,
      meanActual: 0,
      brierScore: 0,
      skillScore: 0,
      buckets: [],
      expectedPayoutCents: 0,
      actualPayoutCents: 0,
      expectedMarginCents: 0,
      actualMarginCents: 0,
      marginVarianceBps: 0,
      verdict: "insufficient_data",
    };
  }

  const points = entries.map((e) => ({
    p: e.modelledWinProbability!,
    won: e.status === "WON" ? 1 : 0,
    entryFeeCents: Number(e.entryFeeCents),
    prizeCents: Number(e.challenge.prizeCents),
    payoutCents: Number(e.payoutCents),
  }));

  const meanPredicted = points.reduce((a, p) => a + p.p, 0) / points.length;
  const meanActual = points.reduce((a, p) => a + p.won, 0) / points.length;

  // Brier score: mean squared error of the probability forecasts.
  const brier = points.reduce((a, p) => a + (p.p - p.won) ** 2, 0) / points.length;
  // Reference model: always predict the observed base rate.
  const reference = points.reduce((a, p) => a + (meanActual - p.won) ** 2, 0) / points.length;
  const skill = reference > 0 ? 1 - brier / reference : 0;

  const buckets: CalibrationBucket[] = [];
  for (let i = 0; i < BUCKET_EDGES.length - 1; i += 1) {
    const from = BUCKET_EDGES[i];
    const to = BUCKET_EDGES[i + 1];
    const inBucket = points.filter((p) => p.p >= from && p.p < to);
    if (inBucket.length === 0) continue;

    const predicted = inBucket.reduce((a, p) => a + p.p, 0) / inBucket.length;
    const actual = inBucket.reduce((a, p) => a + p.won, 0) / inBucket.length;
    buckets.push({
      from,
      to,
      entries: inBucket.length,
      predicted: Number(predicted.toFixed(4)),
      actual: Number(actual.toFixed(4)),
      error: Number((actual - predicted).toFixed(4)),
    });
  }

  const exposure = portfolioExposure(
    points.map((p) => ({
      entryFeeCents: p.entryFeeCents,
      prizeCents: p.prizeCents,
      winProbability: p.p,
    })),
  );
  const actualPayout = points.reduce((a, p) => a + p.payoutCents, 0);
  const totalEntry = points.reduce((a, p) => a + p.entryFeeCents, 0);
  const actualMargin = totalEntry - actualPayout;

  // A gap larger than the sampling noise means the model is genuinely off.
  // One standard deviation of the payout total is the right yardstick here.
  const drift = meanActual - meanPredicted;
  const noise = exposure.payoutStdDevCents > 0 && totalEntry > 0
    ? exposure.payoutStdDevCents / Math.max(totalEntry, 1)
    : 0.05;

  const verdict: CalibrationReport["verdict"] =
    Math.abs(drift) <= Math.max(0.03, noise * 0.5)
      ? "well_calibrated"
      : drift > 0
        ? "too_generous" // players win more often than we priced for
        : "too_harsh";

  return {
    entries: points.length,
    meanPredicted: Number(meanPredicted.toFixed(4)),
    meanActual: Number(meanActual.toFixed(4)),
    brierScore: Number(brier.toFixed(4)),
    skillScore: Number(skill.toFixed(4)),
    buckets,
    expectedPayoutCents: exposure.expectedPayoutCents,
    actualPayoutCents: actualPayout,
    expectedMarginCents: exposure.expectedMarginCents,
    actualMarginCents: actualMargin,
    marginVarianceBps:
      totalEntry > 0
        ? Math.round(((actualMargin - exposure.expectedMarginCents) / totalEntry) * 10_000)
        : 0,
    verdict,
  };
}

/**
 * Live exposure across every entry that has not yet settled.
 *
 * This is the number an operator needs at a glance: if every open entry won,
 * what would we owe, and what do we actually expect to pay?
 */
export async function getOpenExposure(db: Db = prisma) {
  const open = await db.challengeEntry.findMany({
    where: { status: { in: ["RESERVED", "ACTIVE", "SUBMITTED"] } },
    select: {
      entryFeeCents: true,
      modelledWinProbability: true,
      challenge: { select: { prizeCents: true } },
    },
    take: 50_000,
  });

  return portfolioExposure(
    open.map((e) => ({
      entryFeeCents: Number(e.entryFeeCents),
      prizeCents: Number(e.challenge.prizeCents),
      // Unpriced legacy entries fall back to the platform-wide target hit rate.
      winProbability: e.modelledWinProbability ?? 0.25,
    })),
  );
}

/** Per-challenge realised performance, for spotting a single bad configuration. */
export async function getChallengeCalibration(limit = 25, db: Db = prisma) {
  const rows = await db.challenge.findMany({
    where: { status: "SETTLED", entries: { some: { status: { in: ["WON", "LOST"] } } } },
    select: {
      id: true,
      title: true,
      entryFeeCents: true,
      prizeCents: true,
      targetWinProbability: true,
      game: { select: { name: true, accentHex: true } },
      entries: {
        where: { status: { in: ["WON", "LOST"] } },
        select: { status: true, modelledWinProbability: true, payoutCents: true, entryFeeCents: true },
      },
    },
    orderBy: { settledAt: "desc" },
    take: limit,
  });

  return rows
    .map((c) => {
      const graded = c.entries.filter((e) => e.modelledWinProbability !== null);
      if (graded.length === 0) return null;

      const predicted =
        graded.reduce((a, e) => a + (e.modelledWinProbability ?? 0), 0) / graded.length;
      const actual = graded.filter((e) => e.status === "WON").length / graded.length;
      const revenue = graded.reduce((a, e) => a + Number(e.entryFeeCents), 0);
      const paid = graded.reduce((a, e) => a + Number(e.payoutCents), 0);

      return {
        id: c.id,
        title: c.title,
        game: c.game.name,
        accentHex: c.game.accentHex,
        entries: graded.length,
        predicted: Number(predicted.toFixed(4)),
        actual: Number(actual.toFixed(4)),
        error: Number((actual - predicted).toFixed(4)),
        revenueCents: revenue,
        paidCents: paid,
        marginCents: revenue - paid,
      };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null);
}
