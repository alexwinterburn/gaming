import type { NextRequest } from "next/server";
import { z } from "zod";
import { handler, limit, ok, parseBody } from "@/lib/api";
import { requireActiveUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { openVerification } from "@/lib/verification/service";
import { syncMatches } from "@/lib/games/linking";
import { enqueue, QUEUE_NAMES } from "@/lib/queue";
import type { NormalisedStats } from "@/lib/connectors/types";

const schema = z.object({
  challengeId: z.string().cuid(),
  matchResultId: z.string().cuid().optional(),
  claimedStats: z.record(z.string(), z.number()).optional(),
});

/**
 * Submits a result for verification.
 *
 * The player does not get to tell us what happened — they tell us *which match*
 * and we read the numbers ourselves. `claimedStats` is recorded only so the
 * verification case can show a discrepancy if they disagree.
 */
export const POST = handler(async (req: NextRequest) => {
  const user = await requireActiveUser();
  await limit(req, "submit-result", 20, 600, user.id);

  const input = await parseBody(req, schema);

  const entry = await prisma.challengeEntry.findUnique({
    where: { challengeId_userId: { challengeId: input.challengeId, userId: user.id } },
    include: { challenge: true },
  });
  if (!entry) throw notFound("You aren't entered in this challenge.");
  if (!["RESERVED", "ACTIVE"].includes(entry.status)) {
    throw conflict("This entry has already been submitted or settled.");
  }

  const account = await prisma.gameAccount.findUnique({
    where: { userId_gameId: { userId: user.id, gameId: entry.challenge.gameId } },
  });
  if (!account || account.status !== "LINKED") {
    throw badRequest("Your game account is no longer linked.");
  }

  // Pull anything new before we look — the match may not be imported yet.
  await syncMatches({ userId: user.id, gameAccountId: account.id, limit: 10 }).catch(() => null);

  const windowStart = entry.challenge.startsAt ?? entry.joinedAt;

  const match = input.matchResultId
    ? await prisma.matchResult.findFirst({
        where: { id: input.matchResultId, gameAccountId: account.id },
      })
    : await prisma.matchResult.findFirst({
        where: {
          gameAccountId: account.id,
          entryId: null,
          playedAt: { gte: windowStart, lte: entry.challenge.expiresAt },
        },
        orderBy: { playedAt: "desc" },
      });

  if (!match) {
    throw notFound(
      "We couldn't find a verifiable match on your account inside the challenge window yet. Play a match in a supported mode, then try again.",
    );
  }
  if (match.entryId && match.entryId !== entry.id) {
    throw conflict("That match has already been used for another challenge entry.");
  }

  await prisma.matchResult.update({ where: { id: match.id }, data: { entryId: entry.id } });

  const decision = await openVerification({
    entryId: entry.id,
    source: "CONNECTOR_API",
    observedStats: match.stats as NormalisedStats,
    claimedStats: input.claimedStats as NormalisedStats | undefined,
    matchResultId: match.id,
  });

  // Settlement runs out-of-band so a slow grade never blocks the response.
  if (decision.status === "AUTO_PASSED") {
    await enqueue(QUEUE_NAMES.settlement, { challengeId: entry.challengeId });
  }

  return ok({
    caseId: decision.caseId,
    status: decision.status,
    checks: decision.checks,
    score: decision.score,
    match: {
      id: match.id,
      playedAt: match.playedAt,
      mode: match.mode,
      map: match.map,
      stats: match.stats,
    },
  });
});
