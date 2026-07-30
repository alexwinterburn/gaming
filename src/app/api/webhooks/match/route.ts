import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { handler, ok } from "@/lib/api";
import { getEnv } from "@/lib/env";
import { hmacSha256, safeEqual } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { openVerification } from "@/lib/verification/service";
import { storeMatch } from "@/lib/games/linking";
import { enqueue, QUEUE_NAMES } from "@/lib/queue";
import type { NormalisedStats } from "@/lib/connectors/types";

/**
 * Inbound match-verification webhook.
 *
 * This is how a publisher or licensed data partner pushes a completed match to
 * us. Three protections apply, in order:
 *
 *  1. HMAC signature over the raw body — unsigned payloads are never parsed
 *     into anything that touches the database.
 *  2. Replay protection via a unique (provider, externalId) row. A duplicate
 *     delivery is acknowledged with 200 but does no work, because retrying is
 *     normal webhook behaviour and must not double-settle.
 *  3. The match must belong to a linked account, and must fall inside the
 *     challenge window, or it is recorded and ignored.
 */

const payloadSchema = z.object({
  id: z.string().min(1),
  provider: z.string().min(1),
  event: z.literal("match.completed"),
  data: z.object({
    externalAccountId: z.string().min(1),
    gameSlug: z.string().min(1),
    externalMatchId: z.string().min(1),
    playedAt: z.string().datetime(),
    durationSeconds: z.number().int().nonnegative().default(0),
    mode: z.string().max(60).optional(),
    map: z.string().max(60).optional(),
    placement: z.number().int().positive().optional(),
    won: z.boolean().default(false),
    stats: z.record(z.string(), z.number()),
  }),
});

export const POST = handler(async (req: NextRequest) => {
  const raw = await req.text();
  const signature = req.headers.get("x-podium-signature");

  if (!signature) {
    return NextResponse.json(
      { error: { code: "UNAUTHENTICATED", message: "Missing signature." } },
      { status: 401 },
    );
  }
  const expected = hmacSha256(getEnv().MATCH_WEBHOOK_SECRET, raw);
  if (!safeEqual(expected, signature)) {
    return NextResponse.json(
      { error: { code: "FORBIDDEN", message: "Invalid signature." } },
      { status: 403 },
    );
  }

  const payload = payloadSchema.parse(JSON.parse(raw));

  // Replay protection. Unique constraint makes this safe under concurrency.
  const existing = await prisma.webhookEvent.findUnique({
    where: { provider_externalId: { provider: payload.provider, externalId: payload.id } },
  });
  if (existing?.processedAt) {
    return ok({ status: "duplicate", eventId: payload.id });
  }

  const event =
    existing ??
    (await prisma.webhookEvent.create({
      data: {
        provider: payload.provider,
        externalId: payload.id,
        eventType: payload.event,
        signature,
        payload: JSON.parse(raw),
      },
    }));

  try {
    const result = await processMatch(payload.data);
    await prisma.webhookEvent.update({
      where: { id: event.id },
      data: { processedAt: new Date(), attempts: { increment: 1 } },
    });
    return ok({ ...result, processed: true });
  } catch (err) {
    await prisma.webhookEvent.update({
      where: { id: event.id },
      data: { error: (err as Error).message.slice(0, 500), attempts: { increment: 1 } },
    });
    throw err;
  }
});

async function processMatch(data: z.infer<typeof payloadSchema>["data"]) {
  const game = await prisma.game.findUnique({ where: { slug: data.gameSlug } });
  if (!game) return { status: "ignored", reason: "unknown_game" };

  const account = await prisma.gameAccount.findUnique({
    where: { gameId_externalId: { gameId: game.id, externalId: data.externalAccountId } },
  });
  if (!account || account.status !== "LINKED") {
    return { status: "ignored", reason: "account_not_linked" };
  }

  const playedAt = new Date(data.playedAt);

  const duplicate = await prisma.matchResult.findUnique({
    where: {
      gameId_externalMatchId_gameAccountId: {
        gameId: game.id,
        externalMatchId: data.externalMatchId,
        gameAccountId: account.id,
      },
    },
  });
  if (duplicate) return { status: "ignored", reason: "match_already_recorded" };

  const match = await storeMatch(game.id, account.id, {
    externalMatchId: data.externalMatchId,
    playedAt,
    durationSeconds: data.durationSeconds,
    mode: data.mode ?? "unknown",
    map: data.map,
    placement: data.placement,
    won: data.won,
    stats: data.stats as NormalisedStats,
    raw: data as unknown as Record<string, unknown>,
  });
  await prisma.matchResult.update({
    where: { id: match.id },
    data: { source: "WEBHOOK" },
  });

  // Attach to an open entry whose window contains this match, if any.
  const entry = await prisma.challengeEntry.findFirst({
    where: {
      userId: account.userId,
      status: { in: ["RESERVED", "ACTIVE"] },
      challenge: { gameId: game.id, expiresAt: { gte: playedAt } },
    },
    include: { challenge: true },
    orderBy: { joinedAt: "desc" },
  });

  if (!entry) return { status: "recorded", matchId: match.id };

  const windowStart = entry.challenge.startsAt ?? entry.joinedAt;
  if (playedAt < windowStart) {
    return { status: "recorded", matchId: match.id, reason: "outside_window" };
  }

  await prisma.matchResult.update({ where: { id: match.id }, data: { entryId: entry.id } });

  const decision = await openVerification({
    entryId: entry.id,
    source: "WEBHOOK",
    observedStats: data.stats as NormalisedStats,
    matchResultId: match.id,
  });

  if (decision.status === "AUTO_PASSED") {
    await enqueue(QUEUE_NAMES.settlement, { challengeId: entry.challengeId });
  }

  return { status: "verified", matchId: match.id, verification: decision.status };
}
