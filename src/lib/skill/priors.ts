import { prisma, type Db } from "../db";
import { cacheGet, cacheSet } from "../redis";
import { priorFromSamples, type PriorTable } from "./house";
import type { BenchmarkStats } from "./engine";
import { normaliseBenchmarks } from "./engine";

/**
 * Population priors.
 *
 * A player with three imported matches has no usable distribution of their own,
 * but we still have to give them a target. Shrinking toward the population mean
 * for their title is what makes that safe: it stops two lucky games producing
 * an impossible target, and two bad ones producing a free win.
 *
 * Priors are recomputed on a schedule and cached — they move slowly, and this
 * runs on the entry path where latency matters.
 */

const CACHE_TTL_SECONDS = 900;

/** Reads the stored priors for a title, falling back to a live computation. */
export async function getPriors(gameId: string, db: Db = prisma): Promise<PriorTable> {
  const cacheKey = `priors:${gameId}`;
  const cached = await cacheGet<PriorTable>(cacheKey);
  if (cached) return cached;

  const game = await db.game.findUnique({
    where: { id: gameId },
    select: { statPriors: true, statPriorsAt: true },
  });

  const stale =
    !game?.statPriorsAt || Date.now() - game.statPriorsAt.getTime() > 24 * 3_600_000;

  if (game?.statPriors && !stale && Object.keys(game.statPriors as object).length > 0) {
    const priors = game.statPriors as PriorTable;
    await cacheSet(cacheKey, priors, CACHE_TTL_SECONDS);
    return priors;
  }

  const computed = await computePriors(gameId, db);
  await cacheSet(cacheKey, computed, CACHE_TTL_SECONDS);
  return computed;
}

/**
 * Computes priors from every established player's distribution on this title.
 *
 * Uses each player's own mean as one observation rather than pooling raw
 * matches — otherwise a handful of very active players would dominate the
 * population estimate.
 */
export async function computePriors(gameId: string, db: Db = prisma): Promise<PriorTable> {
  const ratings = await db.skillRating.findMany({
    where: { gameId, matchesRated: { gte: 5 } },
    select: { benchmarkStats: true },
    take: 5_000,
  });

  const byStat = new Map<string, number[]>();
  for (const row of ratings) {
    const benchmarks: BenchmarkStats = normaliseBenchmarks(row.benchmarkStats);
    for (const [stat, dist] of Object.entries(benchmarks)) {
      if (!Number.isFinite(dist.mean) || dist.mean <= 0) continue;
      const list = byStat.get(stat) ?? [];
      list.push(dist.mean);
      byStat.set(stat, list);
    }
  }

  const priors: PriorTable = {};
  for (const [stat, values] of byStat) {
    const prior = priorFromSamples(values);
    if (prior) priors[stat] = prior;
  }

  return priors;
}

/** Persists freshly computed priors. Called by the maintenance worker. */
export async function refreshPriors(gameId: string): Promise<PriorTable> {
  const priors = await computePriors(gameId);
  await prisma.game.update({
    where: { id: gameId },
    data: { statPriors: priors as never, statPriorsAt: new Date() },
  });
  await cacheSet(`priors:${gameId}`, priors, CACHE_TTL_SECONDS);
  return priors;
}

export async function refreshAllPriors(): Promise<{ games: number; stats: number }> {
  const games = await prisma.game.findMany({ where: { isActive: true }, select: { id: true } });
  let stats = 0;
  for (const game of games) {
    const priors = await refreshPriors(game.id);
    stats += Object.keys(priors).length;
  }
  return { games: games.length, stats };
}
