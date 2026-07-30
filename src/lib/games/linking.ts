import type { Prisma } from "@prisma/client";
import { prisma, type Db } from "../db";
import { AppError, conflict, notFound } from "../errors";
import { encryptSecret } from "../crypto";
import { audit } from "../audit";
import { getConnector } from "../connectors/registry";
import { getOrCreateRating, rateMatch } from "../skill/service";
import type { ConnectorMatch } from "../connectors/types";

/**
 * Game account linking and match ingestion.
 *
 * Linking is what turns an anonymous sign-up into a rateable player, so two
 * rules are enforced hard:
 *
 *  1. One game account per publisher identity, globally. If someone else has
 *     already linked that account, we refuse — otherwise two people could
 *     enter the same challenge on the same match.
 *  2. One game account per user per title. Swapping requires unlinking, which
 *     is audited, because account swapping is a common smurfing route.
 */

export async function startLink(params: {
  userId: string;
  gameId: string;
  handle?: string;
  platform?: string;
  region?: string;
}) {
  const game = await prisma.game.findUnique({ where: { id: params.gameId } });
  if (!game) throw notFound("Game not found.");
  if (!game.isActive) throw conflict(`${game.name} is not currently available for linking.`);

  const existing = await prisma.gameAccount.findUnique({
    where: { userId_gameId: { userId: params.userId, gameId: params.gameId } },
  });
  if (existing && existing.status === "LINKED") {
    throw conflict(`Your ${game.name} account is already linked.`);
  }

  const connector = getConnector(game.connector);
  const result = await connector.startLink({
    userId: params.userId,
    handle: params.handle,
    platform: params.platform,
    region: params.region,
  });

  return { game, linkMethod: connector.linkMethod, result };
}

export async function completeLink(params: {
  userId: string;
  gameId: string;
  credential: string;
  state?: string;
  platform?: string;
  region?: string;
}) {
  const game = await prisma.game.findUnique({ where: { id: params.gameId } });
  if (!game) throw notFound("Game not found.");

  const connector = getConnector(game.connector);
  const linked = await connector.completeLink({
    userId: params.userId,
    credential: params.credential,
    state: params.state,
    platform: params.platform,
    region: params.region,
  });

  const claimed = await prisma.gameAccount.findFirst({
    where: {
      gameId: params.gameId,
      externalId: linked.profile.externalId,
      status: "LINKED",
      userId: { not: params.userId },
    },
    select: { id: true },
  });
  if (claimed) {
    throw conflict(
      `That ${game.name} account is already linked to another Podium account. Contact support if you believe this is a mistake.`,
    );
  }

  const account = await prisma.$transaction(async (tx) => {
    const saved = await tx.gameAccount.upsert({
      where: { userId_gameId: { userId: params.userId, gameId: params.gameId } },
      create: {
        userId: params.userId,
        gameId: params.gameId,
        externalId: linked.profile.externalId,
        handle: linked.profile.handle,
        platform: linked.profile.platform ?? null,
        region: linked.profile.region ?? null,
        status: "LINKED",
        verifiedAt: new Date(),
        accessTokenEnc: linked.accessToken ? encryptSecret(linked.accessToken) : null,
        refreshTokenEnc: linked.refreshToken ? encryptSecret(linked.refreshToken) : null,
        tokenExpiresAt: linked.tokenExpiresAt ?? null,
        metadata: (linked.profile.metadata ?? {}) as Prisma.InputJsonValue,
      },
      update: {
        externalId: linked.profile.externalId,
        handle: linked.profile.handle,
        platform: linked.profile.platform ?? null,
        region: linked.profile.region ?? null,
        status: "LINKED",
        statusReason: null,
        verifiedAt: new Date(),
        deletedAt: null,
        accessTokenEnc: linked.accessToken ? encryptSecret(linked.accessToken) : null,
        refreshTokenEnc: linked.refreshToken ? encryptSecret(linked.refreshToken) : null,
        tokenExpiresAt: linked.tokenExpiresAt ?? null,
        metadata: (linked.profile.metadata ?? {}) as Prisma.InputJsonValue,
      },
    });

    await getOrCreateRating(params.userId, params.gameId, tx);

    const user = await tx.user.findUniqueOrThrow({ where: { id: params.userId } });
    if (user.onboardingStep === "PROFILE_COMPLETED") {
      await tx.user.update({
        where: { id: params.userId },
        data: { onboardingStep: "GAME_LINKED" },
      });
    }

    await audit(
      {
        actorId: params.userId,
        action: "game_account.link",
        entityType: "GameAccount",
        entityId: saved.id,
        summary: `Linked ${game.name} account ${linked.profile.handle}`,
        after: { gameId: params.gameId, handle: linked.profile.handle },
      },
      tx,
    );

    return saved;
  });

  // Backfill history so the player has a rating immediately rather than after
  // their next few matches.
  const sync = await syncMatches({ userId: params.userId, gameAccountId: account.id, limit: 25 });

  return { account, synced: sync.imported, rated: sync.rated };
}

export async function unlinkAccount(params: {
  userId: string;
  gameAccountId: string;
  actorId?: string;
}): Promise<void> {
  const account = await prisma.gameAccount.findUnique({
    where: { id: params.gameAccountId },
    include: { game: true },
  });
  if (!account || account.userId !== params.userId) throw notFound("Linked account not found.");

  const openEntries = await prisma.challengeEntry.count({
    where: {
      userId: params.userId,
      status: { in: ["RESERVED", "ACTIVE", "SUBMITTED"] },
      challenge: { gameId: account.gameId },
    },
  });
  if (openEntries > 0) {
    throw conflict(
      `You have ${openEntries} open ${account.game.name} challenge${openEntries === 1 ? "" : "s"}. Finish or withdraw from them before unlinking.`,
    );
  }

  await prisma.$transaction(async (tx) => {
    await tx.gameAccount.update({
      where: { id: params.gameAccountId },
      data: {
        status: "REVOKED",
        statusReason: "Unlinked by player",
        accessTokenEnc: null,
        refreshTokenEnc: null,
        deletedAt: new Date(),
      },
    });
    await audit(
      {
        actorId: params.actorId ?? params.userId,
        action: "game_account.unlink",
        entityType: "GameAccount",
        entityId: params.gameAccountId,
        summary: `Unlinked ${account.game.name} account ${account.handle}`,
      },
      tx,
    );
  });
}

/**
 * Pulls new matches from the connector, stores them, and rates them.
 * Idempotent: the (game, externalMatchId, account) unique constraint means a
 * re-run imports nothing.
 */
export async function syncMatches(params: {
  userId: string;
  gameAccountId: string;
  limit?: number;
  since?: Date;
}): Promise<{ imported: number; rated: number }> {
  const account = await prisma.gameAccount.findUnique({
    where: { id: params.gameAccountId },
    include: { game: true },
  });
  if (!account) throw notFound("Linked account not found.");
  if (account.status !== "LINKED") throw conflict("This account is not currently linked.");

  const connector = getConnector(account.game.connector);

  let result;
  try {
    result = await connector.fetchMatches({
      externalId: account.externalId,
      since: params.since ?? account.lastSyncedAt ?? undefined,
      cursor: account.syncCursor,
      limit: params.limit ?? 20,
    });
  } catch (err) {
    await prisma.gameAccount.update({
      where: { id: account.id },
      data: { status: "STALE", statusReason: (err as Error).message.slice(0, 200) },
    });
    throw new AppError("CONNECTOR_ERROR", `Couldn't reach ${account.game.publisher} right now. Try again shortly.`);
  }

  let imported = 0;
  let rated = 0;

  for (const match of result.matches) {
    const existing = await prisma.matchResult.findUnique({
      where: {
        gameId_externalMatchId_gameAccountId: {
          gameId: account.gameId,
          externalMatchId: match.externalMatchId,
          gameAccountId: account.id,
        },
      },
      select: { id: true },
    });
    if (existing) continue;

    const created = await storeMatch(account.gameId, account.id, match);
    imported += 1;

    // Connector-sourced matches are trusted for rating purposes; only matches
    // attached to a paid entry go through the verification queue.
    const update = await rateMatch({
      userId: params.userId,
      gameId: account.gameId,
      matchResultId: created.id,
      match: {
        stats: match.stats,
        won: match.won,
        placement: match.placement,
        playedAt: match.playedAt,
      },
    });
    if (update) rated += 1;
  }

  await prisma.gameAccount.update({
    where: { id: account.id },
    data: { lastSyncedAt: new Date(), syncCursor: result.nextCursor },
  });

  return { imported, rated };
}

async function storeMatch(gameId: string, gameAccountId: string, match: ConnectorMatch, db: Db = prisma) {
  return db.matchResult.create({
    data: {
      gameId,
      gameAccountId,
      externalMatchId: match.externalMatchId,
      playedAt: match.playedAt,
      durationSeconds: match.durationSeconds,
      mode: match.mode,
      map: match.map ?? null,
      placement: match.placement ?? null,
      won: match.won,
      stats: match.stats as Prisma.InputJsonValue,
      raw: match.raw as Prisma.InputJsonValue,
      source: "CONNECTOR_API",
      trusted: true,
    },
  });
}

export async function listLinkedAccounts(userId: string) {
  return prisma.gameAccount.findMany({
    where: { userId, deletedAt: null },
    include: { game: true },
    orderBy: { createdAt: "asc" },
  });
}

/** Finds the most recent unused match for an entry — the settlement candidate. */
export async function findMatchForEntry(params: {
  userId: string;
  gameId: string;
  after?: Date;
}) {
  const account = await prisma.gameAccount.findUnique({
    where: { userId_gameId: { userId: params.userId, gameId: params.gameId } },
  });
  if (!account) return null;

  return prisma.matchResult.findFirst({
    where: {
      gameAccountId: account.id,
      entryId: null,
      ...(params.after ? { playedAt: { gte: params.after } } : {}),
    },
    orderBy: { playedAt: "desc" },
  });
}

export { storeMatch };
