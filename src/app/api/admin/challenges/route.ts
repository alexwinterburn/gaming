import type { NextRequest } from "next/server";
import { z } from "zod";
import { created, handler, ok, parseBody } from "@/lib/api";
import { createChallengeSchema } from "@/lib/validation/schemas";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { badRequest } from "@/lib/errors";
import { audit } from "@/lib/audit";
import { slugify } from "@/lib/utils";
import { cancelChallenge, lockChallenge, settleChallenge } from "@/lib/challenges/service";
import { probabilityForMargin, resolveHouseConfig, validateChallengeEconomics } from "@/lib/skill/house";
import { nanoid } from "nanoid";

export const GET = handler(async () => {
  await requirePermission("challenge.read");
  const items = await prisma.challenge.findMany({
    where: { deletedAt: null },
    include: {
      game: { select: { name: true, accentHex: true } },
      _count: { select: { entries: true } },
    },
    orderBy: [{ status: "asc" }, { expiresAt: "asc" }],
    take: 100,
  });
  return ok({ items });
});

export const POST = handler(async (req: NextRequest) => {
  const actor = await requirePermission("challenge.manage");
  const input = await parseBody(req, createChallengeSchema);

  if (input.format === "TOURNAMENT" && !input.prizeStructure?.length) {
    throw badRequest("Tournaments need a prize structure.");
  }
  if (input.format === "BENCHMARK" && input.maxEntrants < 1) {
    throw badRequest("Benchmark challenges need at least one entrant slot.");
  }
  if (
    input.minSkillRating !== undefined &&
    input.maxSkillRating !== undefined &&
    input.minSkillRating > input.maxSkillRating
  ) {
    throw badRequest("The minimum rating cannot exceed the maximum.");
  }

  const expiresAt = new Date(input.expiresAt);
  if (expiresAt <= new Date()) throw badRequest("Expiry must be in the future.");

  // ---------------------------------------------------------------------
  // House economics guard rail. A challenge that loses money in expectation
  // has to be a deliberate choice, not a typo that ships.
  // ---------------------------------------------------------------------
  const game = await prisma.game.findUnique({ where: { id: input.gameId } });
  if (!game) throw badRequest("Unknown game.");

  const houseConfig = resolveHouseConfig(game.houseConfig);
  const marginBps = input.houseMarginBps ?? houseConfig.targetMarginBps;
  const targetWinProbability =
    input.targetWinProbability ??
    (input.entryFeeCents > 0 && input.prizeCents > 0
      ? probabilityForMargin(input.entryFeeCents, input.prizeCents, marginBps)
      : null);

  const economics = validateChallengeEconomics({
    entryFeeCents: BigInt(input.entryFeeCents),
    prizeCents: BigInt(input.prizeCents),
    rakeBps: input.rakeBps ?? 1000,
    expectedWinProbability: targetWinProbability ?? 0.35,
    config: houseConfig,
  });

  if (!economics.ok && !input.overrideEconomics) {
    throw badRequest(economics.errors[0], {
      errors: economics.errors,
      warnings: economics.warnings,
      economics: economics.economics,
      hint: "Set overrideEconomics to publish anyway — the decision is recorded in the audit log.",
    });
  }

  const challenge = await prisma.challenge.create({
    data: {
      slug: `${slugify(input.title)}-${nanoid(6).toLowerCase()}`,
      gameId: input.gameId,
      creatorId: actor.id,
      title: input.title,
      description: input.description,
      format: input.format,
      status: "OPEN",
      entryFeeCents: BigInt(input.entryFeeCents),
      prizeCents: BigInt(input.prizeCents),
      rakeBps: input.rakeBps ?? 1000,
      difficulty: input.difficulty,
      maxEntrants: input.maxEntrants,
      targetWinProbability,
      houseMarginBps: marginBps,
      objectives: input.objectives,
      prizeStructure: input.prizeStructure ?? [],
      eligibility: input.eligibility ?? {},
      minSkillRating: input.minSkillRating ?? null,
      maxSkillRating: input.maxSkillRating ?? null,
      expiresAt,
      startsAt: input.startsAt ? new Date(input.startsAt) : null,
    },
  });

  await audit({
    actorId: actor.id,
    actorRole: actor.role,
    action: "challenge.create",
    entityType: "Challenge",
    entityId: challenge.id,
    summary: `Created "${challenge.title}"`,
    after: {
      entryFeeCents: input.entryFeeCents,
      prizeCents: input.prizeCents,
      format: input.format,
      targetWinProbability,
      houseMarginBps: marginBps,
      expectedMarginCents: economics.economics.expectedMarginCents,
    },
    reason: input.overrideEconomics
      ? `Published despite economics warning: ${economics.errors.join("; ")}`
      : null,
  });

  return created({
    id: challenge.id,
    slug: challenge.slug,
    economics: economics.economics,
    warnings: economics.warnings,
  });
});

const actionSchema = z.object({
  challengeId: z.string().cuid(),
  action: z.enum(["lock", "cancel", "settle"]),
  reason: z.string().trim().max(500).optional(),
});

export const PATCH = handler(async (req: NextRequest) => {
  const actor = await requirePermission("challenge.manage");
  const input = await parseBody(req, actionSchema);

  switch (input.action) {
    case "lock":
      await lockChallenge(input.challengeId, actor.id);
      return ok({ status: "LOCKED" });

    case "cancel": {
      if (!input.reason || input.reason.trim().length < 8) {
        throw badRequest("Cancelling refunds every entry — give a reason of at least 8 characters.");
      }
      const result = await cancelChallenge({
        challengeId: input.challengeId,
        reason: input.reason,
        actorId: actor.id,
      });
      return ok({ status: "CANCELLED", refunded: result.refunded });
    }

    case "settle": {
      const result = await settleChallenge({ challengeId: input.challengeId, actorId: actor.id });
      if (!result) return ok({ status: "NO_OP" });
      return ok({
        status: "SETTLED",
        winners: result.outcomes.filter((o) => o.won).length,
        totalPaidCents: Number(result.totalPaidCents),
      });
    }
  }
});
