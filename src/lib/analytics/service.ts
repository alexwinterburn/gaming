import { prisma } from "../db";
import { ZERO } from "../money";
import { cacheGet, cacheSet } from "../redis";

/**
 * Analytics.
 *
 * Aggregations run against the operational database with short-lived caching.
 * At real volume these become materialised views or a warehouse sync; the
 * function signatures are the contract the dashboard depends on, so that swap
 * is a data-layer change only.
 */

export type Timeseries = { date: string; value: number }[];

export type OverviewMetrics = {
  signups: { total: number; last7: number; last30: number; trend: number };
  activeUsers: { dau: number; wau: number; mau: number; stickiness: number };
  funnel: { stage: string; count: number; rate: number }[];
  money: {
    depositsCents: number;
    prizePaidCents: number;
    rakeCents: number;
    withdrawalsCents: number;
    netRevenueCents: number;
  };
  challenges: {
    open: number;
    settled: number;
    completionRate: number;
    avgEntrants: number;
    winRate: number;
  };
  risk: { openFlags: number; confirmedFlags: number; fraudRate: number; pendingReviews: number };
  support: { open: number; resolved7d: number; avgFirstResponseHours: number };
};

const CACHE_TTL = 60;

function daysAgo(n: number): Date {
  return new Date(Date.now() - n * 86_400_000);
}

export async function getOverview(): Promise<OverviewMetrics> {
  const cached = await cacheGet<OverviewMetrics>("analytics:overview");
  if (cached) return cached;

  const [
    totalUsers,
    signups7,
    signups30,
    signupsPrev7,
    activeEntries1,
    activeEntries7,
    activeEntries30,
  ] = await Promise.all([
    prisma.user.count({ where: { deletedAt: null, role: "PLAYER" } }),
    prisma.user.count({ where: { createdAt: { gte: daysAgo(7) }, role: "PLAYER" } }),
    prisma.user.count({ where: { createdAt: { gte: daysAgo(30) }, role: "PLAYER" } }),
    prisma.user.count({
      where: { createdAt: { gte: daysAgo(14), lt: daysAgo(7) }, role: "PLAYER" },
    }),
    prisma.challengeEntry.findMany({
      where: { joinedAt: { gte: daysAgo(1) } },
      select: { userId: true },
      distinct: ["userId"],
    }),
    prisma.challengeEntry.findMany({
      where: { joinedAt: { gte: daysAgo(7) } },
      select: { userId: true },
      distinct: ["userId"],
    }),
    prisma.challengeEntry.findMany({
      where: { joinedAt: { gte: daysAgo(30) } },
      select: { userId: true },
      distinct: ["userId"],
    }),
  ]);

  const [withGame, withDeposit, withEntry, withWin] = await Promise.all([
    prisma.user.count({ where: { gameAccounts: { some: { status: "LINKED" } } } }),
    prisma.user.count({ where: { wallet: { lifetimeDepositsCents: { gt: 0 } } } }),
    prisma.user.count({ where: { entries: { some: {} } } }),
    prisma.user.count({ where: { entries: { some: { status: "WON" } } } }),
  ]);

  const [deposits, prizes, rake, withdrawals] = await Promise.all([
    prisma.ledgerTransaction.aggregate({ where: { type: "DEPOSIT", status: "POSTED" }, _sum: { amountCents: true } }),
    prisma.ledgerTransaction.aggregate({ where: { type: "PRIZE_PAYOUT", status: "POSTED" }, _sum: { amountCents: true } }),
    prisma.ledgerEntry.aggregate({
      where: { account: { type: "SYSTEM_PLATFORM_FEE" }, amountCents: { gt: 0 } },
      _sum: { amountCents: true },
    }),
    prisma.withdrawalRequest.aggregate({ where: { status: "PAID" }, _sum: { amountCents: true } }),
  ]);

  const [openChallenges, settledChallenges, allEntries, wonEntries, cancelledChallenges] =
    await Promise.all([
      prisma.challenge.count({ where: { status: { in: ["OPEN", "LOCKED"] }, deletedAt: null } }),
      prisma.challenge.count({ where: { status: "SETTLED" } }),
      prisma.challengeEntry.count(),
      prisma.challengeEntry.count({ where: { status: "WON" } }),
      prisma.challenge.count({ where: { status: { in: ["CANCELLED", "EXPIRED"] } } }),
    ]);

  const [openFlags, confirmedFlags, pendingReviews, flaggedUsers] = await Promise.all([
    prisma.fraudFlag.count({ where: { status: { in: ["OPEN", "INVESTIGATING"] } } }),
    prisma.fraudFlag.count({ where: { status: "CONFIRMED" } }),
    prisma.verificationCase.count({ where: { status: { in: ["MANUAL_REVIEW", "ESCALATED"] } } }),
    prisma.fraudFlag.findMany({ select: { userId: true }, distinct: ["userId"] }),
  ]);

  const [openTickets, resolvedTickets, respondedTickets] = await Promise.all([
    prisma.supportTicket.count({ where: { status: { in: ["OPEN", "WAITING_ON_SUPPORT"] } } }),
    prisma.supportTicket.count({ where: { resolvedAt: { gte: daysAgo(7) } } }),
    prisma.supportTicket.findMany({
      where: { firstResponseAt: { not: null } },
      select: { createdAt: true, firstResponseAt: true },
      take: 200,
    }),
  ]);

  const avgFirstResponseHours =
    respondedTickets.length > 0
      ? respondedTickets.reduce(
          (a, t) => a + (t.firstResponseAt!.getTime() - t.createdAt.getTime()) / 3_600_000,
          0,
        ) / respondedTickets.length
      : 0;

  const dau = activeEntries1.length;
  const wau = activeEntries7.length;
  const mau = activeEntries30.length;

  const funnelBase = Math.max(totalUsers, 1);
  const overview: OverviewMetrics = {
    signups: {
      total: totalUsers,
      last7: signups7,
      last30: signups30,
      trend: signupsPrev7 > 0 ? (signups7 - signupsPrev7) / signupsPrev7 : signups7 > 0 ? 1 : 0,
    },
    activeUsers: { dau, wau, mau, stickiness: mau > 0 ? dau / mau : 0 },
    funnel: [
      { stage: "Signed up", count: totalUsers, rate: 1 },
      { stage: "Linked a game", count: withGame, rate: withGame / funnelBase },
      { stage: "Funded wallet", count: withDeposit, rate: withDeposit / funnelBase },
      { stage: "Entered a challenge", count: withEntry, rate: withEntry / funnelBase },
      { stage: "Won a prize", count: withWin, rate: withWin / funnelBase },
    ],
    money: {
      depositsCents: Number(deposits._sum.amountCents ?? ZERO),
      prizePaidCents: Number(prizes._sum.amountCents ?? ZERO),
      rakeCents: Number(rake._sum.amountCents ?? ZERO),
      withdrawalsCents: Number(withdrawals._sum.amountCents ?? ZERO),
      netRevenueCents: Number(rake._sum.amountCents ?? ZERO),
    },
    challenges: {
      open: openChallenges,
      settled: settledChallenges,
      completionRate:
        settledChallenges + cancelledChallenges > 0
          ? settledChallenges / (settledChallenges + cancelledChallenges)
          : 0,
      avgEntrants: settledChallenges > 0 ? allEntries / (settledChallenges + openChallenges || 1) : 0,
      winRate: allEntries > 0 ? wonEntries / allEntries : 0,
    },
    risk: {
      openFlags,
      confirmedFlags,
      fraudRate: totalUsers > 0 ? flaggedUsers.length / totalUsers : 0,
      pendingReviews,
    },
    support: {
      open: openTickets,
      resolved7d: resolvedTickets,
      avgFirstResponseHours: Number(avgFirstResponseHours.toFixed(1)),
    },
  };

  await cacheSet("analytics:overview", overview, CACHE_TTL);
  return overview;
}

/** Daily signup counts for the last `days` days, zero-filled. */
export async function getSignupSeries(days = 30): Promise<Timeseries> {
  const rows = await prisma.$queryRaw<{ day: Date; count: bigint }[]>`
    SELECT date_trunc('day', "createdAt") AS day, COUNT(*)::bigint AS count
    FROM users
    WHERE "createdAt" >= NOW() - (${days} || ' days')::interval
      AND role = 'PLAYER'
    GROUP BY 1
    ORDER BY 1
  `;
  return zeroFill(rows.map((r) => ({ date: iso(r.day), value: Number(r.count) })), days);
}

export async function getRevenueSeries(days = 30): Promise<Timeseries> {
  const rows = await prisma.$queryRaw<{ day: Date; total: bigint }[]>`
    SELECT date_trunc('day', e."createdAt") AS day, SUM(e."amountCents")::bigint AS total
    FROM ledger_entries e
    JOIN ledger_accounts a ON a.id = e."accountId"
    WHERE a.type = 'SYSTEM_PLATFORM_FEE'
      AND e."amountCents" > 0
      AND e."createdAt" >= NOW() - (${days} || ' days')::interval
    GROUP BY 1
    ORDER BY 1
  `;
  return zeroFill(rows.map((r) => ({ date: iso(r.day), value: Number(r.total) })), days);
}

export async function getEntrySeries(days = 30): Promise<Timeseries> {
  const rows = await prisma.$queryRaw<{ day: Date; count: bigint }[]>`
    SELECT date_trunc('day', "joinedAt") AS day, COUNT(*)::bigint AS count
    FROM challenge_entries
    WHERE "joinedAt" >= NOW() - (${days} || ' days')::interval
    GROUP BY 1
    ORDER BY 1
  `;
  return zeroFill(rows.map((r) => ({ date: iso(r.day), value: Number(r.count) })), days);
}

/**
 * Weekly retention cohorts: for each signup week, the share of that cohort
 * that entered a challenge in each subsequent week.
 */
export async function getRetentionCohorts(weeks = 6) {
  const rows = await prisma.$queryRaw<
    { cohort: Date; week_offset: number; users: bigint; cohort_size: bigint }[]
  >`
    WITH cohorts AS (
      SELECT id, date_trunc('week', "createdAt") AS cohort
      FROM users
      WHERE role = 'PLAYER' AND "createdAt" >= NOW() - (${weeks * 7} || ' days')::interval
    ),
    sizes AS (
      SELECT cohort, COUNT(*)::bigint AS cohort_size FROM cohorts GROUP BY 1
    ),
    activity AS (
      SELECT DISTINCT c.cohort,
             FLOOR(EXTRACT(EPOCH FROM (date_trunc('week', e."joinedAt") - c.cohort)) / 604800)::int AS week_offset,
             c.id
      FROM cohorts c
      JOIN challenge_entries e ON e."userId" = c.id
    )
    SELECT a.cohort, a.week_offset, COUNT(DISTINCT a.id)::bigint AS users, s.cohort_size
    FROM activity a
    JOIN sizes s ON s.cohort = a.cohort
    WHERE a.week_offset >= 0
    GROUP BY a.cohort, a.week_offset, s.cohort_size
    ORDER BY a.cohort, a.week_offset
  `;

  const byCohort = new Map<string, { size: number; weeks: Record<number, number> }>();
  for (const r of rows) {
    const key = iso(r.cohort);
    const entry = byCohort.get(key) ?? { size: Number(r.cohort_size), weeks: {} };
    entry.weeks[r.week_offset] = Number(r.users) / Number(r.cohort_size);
    byCohort.set(key, entry);
  }

  return [...byCohort.entries()]
    .map(([cohort, v]) => ({ cohort, size: v.size, weeks: v.weeks }))
    .sort((a, b) => b.cohort.localeCompare(a.cohort));
}

/**
 * Lifetime value proxy: net platform revenue per player, cohorted by signup month.
 * Rake is the revenue line — prize money is pass-through, not income.
 */
export async function getLtvByCohort() {
  const rows = await prisma.$queryRaw<
    { cohort: Date; players: bigint; rake: bigint; deposits: bigint }[]
  >`
    WITH cohorts AS (
      SELECT u.id, date_trunc('month', u."createdAt") AS cohort
      FROM users u WHERE u.role = 'PLAYER'
    ),
    entry_rake AS (
      SELECT e."userId", SUM(FLOOR(e."entryFeeCents" * c."rakeBps" / 10000.0))::bigint AS rake
      FROM challenge_entries e
      JOIN challenges c ON c.id = e."challengeId"
      WHERE e.status IN ('WON','LOST','DISQUALIFIED')
      GROUP BY 1
    ),
    dep AS (
      SELECT w."userId", w."lifetimeDepositsCents" AS deposits FROM wallets w
    )
    SELECT co.cohort,
           COUNT(DISTINCT co.id)::bigint AS players,
           COALESCE(SUM(er.rake), 0)::bigint AS rake,
           COALESCE(SUM(d.deposits), 0)::bigint AS deposits
    FROM cohorts co
    LEFT JOIN entry_rake er ON er."userId" = co.id
    LEFT JOIN dep d ON d."userId" = co.id
    GROUP BY 1
    ORDER BY 1 DESC
    LIMIT 12
  `;

  return rows.map((r) => ({
    cohort: iso(r.cohort).slice(0, 7),
    players: Number(r.players),
    revenueCents: Number(r.rake),
    depositsCents: Number(r.deposits),
    ltvCents: Number(r.players) > 0 ? Math.round(Number(r.rake) / Number(r.players)) : 0,
    arpuCents: Number(r.players) > 0 ? Math.round(Number(r.deposits) / Number(r.players)) : 0,
  }));
}

export async function getGameBreakdown() {
  const games = await prisma.game.findMany({
    where: { isActive: true },
    include: {
      _count: { select: { gameAccounts: true, challenges: true } },
    },
    orderBy: { sortOrder: "asc" },
  });

  const entryCounts = await prisma.challengeEntry.groupBy({
    by: ["challengeId"],
    _count: true,
  });
  const challengeGames = await prisma.challenge.findMany({ select: { id: true, gameId: true } });
  const gameOf = new Map(challengeGames.map((c) => [c.id, c.gameId]));

  const entriesByGame = new Map<string, number>();
  for (const row of entryCounts) {
    const gameId = gameOf.get(row.challengeId);
    if (!gameId) continue;
    entriesByGame.set(gameId, (entriesByGame.get(gameId) ?? 0) + row._count);
  }

  return games.map((g) => ({
    id: g.id,
    name: g.name,
    slug: g.slug,
    accentHex: g.accentHex,
    linkedAccounts: g._count.gameAccounts,
    challenges: g._count.challenges,
    entries: entriesByGame.get(g.id) ?? 0,
  }));
}

function iso(d: Date): string {
  return new Date(d).toISOString().slice(0, 10);
}

function zeroFill(series: Timeseries, days: number): Timeseries {
  const map = new Map(series.map((p) => [p.date, p.value]));
  const out: Timeseries = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const date = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
    out.push({ date, value: map.get(date) ?? 0 });
  }
  return out;
}
