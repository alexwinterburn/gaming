import type { Prisma } from "@prisma/client";
import { prisma, type Db } from "../db";
import { notFound } from "../errors";
import {
  applyMatch,
  computeTrend,
  confidenceFrom,
  initialState,
  normaliseBenchmarks,
  resolveConfig,
  tierFor,
  tierProgress,
  type MatchInput,
  type RatingState,
  type RatingUpdate,
} from "./engine";

/**
 * Persistence + orchestration around the pure rating engine.
 * The engine stays free of Prisma so it can be reasoned about and tested alone.
 */

export async function getOrCreateRating(userId: string, gameId: string, db: Db = prisma) {
  const existing = await db.skillRating.findUnique({ where: { userId_gameId: { userId, gameId } } });
  if (existing) return existing;

  const game = await db.game.findUnique({ where: { id: gameId } });
  if (!game) throw notFound("Game not found.");
  const config = resolveConfig(game.ratingConfig);
  const state = initialState(config);

  return db.skillRating.create({
    data: {
      userId,
      gameId,
      rating: state.rating,
      deviation: state.deviation,
      confidence: state.confidence,
      tier: tierFor(state.rating),
      volatility: state.volatility,
      benchmarkStats: {},
    },
  });
}

function toState(row: {
  rating: number;
  deviation: number;
  confidence: number;
  matchesRated: number;
  volatility: number;
  benchmarkStats: Prisma.JsonValue;
}): RatingState {
  return {
    rating: row.rating,
    deviation: row.deviation,
    confidence: row.confidence,
    matchesRated: row.matchesRated,
    volatility: row.volatility,
    benchmarks: normaliseBenchmarks(row.benchmarkStats),
  };
}

/**
 * Rates one verified match and persists the result plus its explanation.
 * Idempotent per match: re-processing a match id is a no-op.
 */
export async function rateMatch(params: {
  userId: string;
  gameId: string;
  matchResultId: string;
  match: MatchInput;
}, db: Db = prisma): Promise<RatingUpdate | null> {
  const game = await db.game.findUnique({ where: { id: params.gameId } });
  if (!game) throw notFound("Game not found.");

  const rating = await getOrCreateRating(params.userId, params.gameId, db);

  const alreadyRated = await db.skillRatingEvent.findFirst({
    where: { skillRatingId: rating.id, matchResultId: params.matchResultId },
    select: { id: true },
  });
  if (alreadyRated) return null;

  const config = resolveConfig(game.ratingConfig);
  const update = applyMatch(toState(rating), params.match, config);

  await db.skillRatingEvent.create({
    data: {
      skillRatingId: rating.id,
      matchResultId: params.matchResultId,
      ratingBefore: update.before.rating,
      ratingAfter: update.after.rating,
      delta: update.delta,
      confidenceBefore: update.before.confidence,
      confidenceAfter: update.after.confidence,
      reasons: update.reasons as unknown as Prisma.InputJsonValue,
      summary: update.summary,
    },
  });

  const recent = await db.skillRatingEvent.findMany({
    where: { skillRatingId: rating.id },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { delta: true },
  });

  await db.skillRating.update({
    where: { id: rating.id },
    data: {
      rating: update.after.rating,
      deviation: update.after.deviation,
      confidence: update.after.confidence,
      volatility: update.after.volatility,
      matchesRated: update.after.matchesRated,
      tier: tierFor(update.after.rating),
      trend: computeTrend(recent.map((r) => r.delta)),
      benchmarkStats: update.after.benchmarks as unknown as Prisma.InputJsonValue,
      lastMatchAt: params.match.playedAt,
    },
  });

  return update;
}

/**
 * Rebuilds a rating from scratch over its match history.
 * Used after a config change, or when a fraud investigation voids matches.
 */
export async function recomputeRating(userId: string, gameId: string): Promise<RatingState> {
  const game = await prisma.game.findUnique({ where: { id: gameId } });
  if (!game) throw notFound("Game not found.");
  const config = resolveConfig(game.ratingConfig);

  const rating = await getOrCreateRating(userId, gameId);
  const account = await prisma.gameAccount.findUnique({
    where: { userId_gameId: { userId, gameId } },
    select: { id: true },
  });

  const matches = account
    ? await prisma.matchResult.findMany({
        where: { gameAccountId: account.id, trusted: true },
        orderBy: { playedAt: "asc" },
      })
    : [];

  let state = initialState(config);
  await prisma.skillRatingEvent.deleteMany({ where: { skillRatingId: rating.id } });

  const deltas: number[] = [];
  for (const m of matches) {
    const update = applyMatch(
      state,
      {
        stats: m.stats as Record<string, number>,
        won: m.won,
        placement: m.placement,
        playedAt: m.playedAt,
      },
      config,
    );
    state = update.after;
    deltas.unshift(update.delta);
    await prisma.skillRatingEvent.create({
      data: {
        skillRatingId: rating.id,
        matchResultId: m.id,
        ratingBefore: update.before.rating,
        ratingAfter: update.after.rating,
        delta: update.delta,
        confidenceBefore: update.before.confidence,
        confidenceAfter: update.after.confidence,
        reasons: update.reasons as unknown as Prisma.InputJsonValue,
        summary: update.summary,
      },
    });
  }

  await prisma.skillRating.update({
    where: { id: rating.id },
    data: {
      rating: state.rating,
      deviation: state.deviation,
      confidence: state.confidence,
      volatility: state.volatility,
      matchesRated: state.matchesRated,
      tier: tierFor(state.rating),
      trend: computeTrend(deltas),
      benchmarkStats: state.benchmarks as unknown as Prisma.InputJsonValue,
      lastMatchAt: matches.at(-1)?.playedAt ?? null,
    },
  });

  return state;
}

export type SkillSummary = {
  gameId: string;
  gameSlug: string;
  gameName: string;
  accentHex: string;
  rating: number;
  tier: string;
  nextTier: string | null;
  tierPct: number;
  confidence: number;
  matchesRated: number;
  trend: number;
  /** Human-readable form label derived from trend. */
  form: "rising" | "steady" | "falling";
  established: boolean;
  lastMatchAt: Date | null;
  benchmarks: Record<string, number>;
};

export async function getSkillSummaries(userId: string): Promise<SkillSummary[]> {
  const rows = await prisma.skillRating.findMany({
    where: { userId },
    include: { game: true },
    orderBy: { rating: "desc" },
  });

  return rows.map((r) => {
    const progress = tierProgress(r.rating);
    const distributions = normaliseBenchmarks(r.benchmarkStats);
    const benchmarks = Object.fromEntries(
      Object.entries(distributions).map(([k, v]) => [k, v.mean]),
    );
    return {
      gameId: r.gameId,
      gameSlug: r.game.slug,
      gameName: r.game.name,
      accentHex: r.game.accentHex,
      rating: Math.round(r.rating),
      tier: r.tier,
      nextTier: progress.next,
      tierPct: progress.pct,
      confidence: r.confidence,
      matchesRated: r.matchesRated,
      trend: r.trend,
      form: r.trend > 8 ? "rising" : r.trend < -8 ? "falling" : "steady",
      established: r.matchesRated >= 12,
      lastMatchAt: r.lastMatchAt,
      benchmarks,
    };
  });
}

export async function getRatingHistory(userId: string, gameId: string, limit = 20) {
  const rating = await prisma.skillRating.findUnique({
    where: { userId_gameId: { userId, gameId } },
    select: { id: true },
  });
  if (!rating) return [];
  return prisma.skillRatingEvent.findMany({
    where: { skillRatingId: rating.id },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: {
      matchResult: {
        select: { externalMatchId: true, mode: true, map: true, playedAt: true, won: true },
      },
    },
  });
}

export { confidenceFrom, tierFor, tierProgress };
