import type { Challenge, ChallengeEntry, Prisma } from "@prisma/client";
import { prisma } from "../db";
import { conflict, eligibilityFailed, notFound } from "../errors";
import { ZERO, applyBps, splitByBps, type Cents } from "../money";
import { audit } from "../audit";
import { withLock } from "../redis";
import { checkEntryEligibility } from "../compliance/service";
import { holdEntryFee, captureEntryFee, refundEntryFee, creditPrize } from "../wallet/service";
import { getOrCreateRating } from "../skill/service";
import { normaliseBenchmarks } from "../skill/engine";
import { getPriors } from "../skill/priors";
import { economicsFor, probabilityForMargin, resolveHouseConfig } from "../skill/house";
import { notify } from "../notifications/service";
import {
  evaluateObjectives,
  jointWinProbability,
  parseObjectives,
  resolveObjectives,
  type ResolvedObjective,
} from "./objectives";

/**
 * Challenge lifecycle.
 *
 *   OPEN -> (entries) -> LOCKED -> AWAITING_VERIFICATION -> SETTLED
 *                          \-> CANCELLED / EXPIRED (all entries refunded)
 *
 * Money rules, in one place so they are auditable:
 *
 *  - Entering places a *hold*: available -> reserved. Nothing is spent yet.
 *  - Leaving before lock releases the hold in full. No fee, no penalty.
 *  - Settlement captures holds (reserved -> prize pool + rake), then pays prizes
 *    from the prize pool. Capture happens before payout, always.
 *  - Cancellation at any point refunds every outstanding hold.
 */

export type ChallengeWithGame = Challenge & {
  game: { id: string; slug: string; name: string; accentHex: string; iconUrl: string | null };
  _count?: { entries: number };
};

export type EnterResult = {
  entry: ChallengeEntry;
  targets: ResolvedObjective[];
  holdTransactionId: string | null;
  /** Modelled joint chance this player clears every objective. */
  winProbability: number | null;
};

/** Places an entry: eligibility -> hold -> entry row, atomically. */
export async function enterChallenge(params: {
  userId: string;
  challengeId: string;
  ip?: string | null;
  deviceFingerprint?: string | null;
}): Promise<EnterResult> {
  const challenge = await prisma.challenge.findUnique({
    where: { id: params.challengeId },
    include: { game: true },
  });
  if (!challenge || challenge.deletedAt) throw notFound("Challenge not found.");

  if (challenge.status !== "OPEN") {
    throw conflict(
      challenge.status === "LOCKED"
        ? "Entries for this challenge have closed."
        : "This challenge is no longer accepting entries.",
    );
  }
  if (challenge.expiresAt <= new Date()) throw conflict("This challenge has expired.");

  // Checked before capacity: a player who is already in should be told that,
  // not that the challenge they are in is full.
  const alreadyEntered = await prisma.challengeEntry.findUnique({
    where: { challengeId_userId: { challengeId: challenge.id, userId: params.userId } },
    select: { id: true },
  });
  if (alreadyEntered) throw conflict("You have already entered this challenge.");

  if (challenge.entrantCount >= challenge.maxEntrants) {
    throw conflict("This challenge is full.");
  }

  const user = await prisma.user.findUnique({ where: { id: params.userId } });
  if (!user) throw notFound("User not found.");

  const account = await prisma.gameAccount.findUnique({
    where: { userId_gameId: { userId: params.userId, gameId: challenge.gameId } },
  });
  if (!account || account.status !== "LINKED") {
    throw eligibilityFailed(
      `Link your ${challenge.game.name} account before entering this challenge.`,
      { code: "game_account_required", gameSlug: challenge.game.slug },
    );
  }

  const rating = await getOrCreateRating(params.userId, challenge.gameId);
  const gate = await checkEntryEligibility({
    user,
    challenge,
    skillRating: { rating: rating.rating, tier: rating.tier, confidence: rating.confidence },
  });
  if (!gate.allowed) {
    throw eligibilityFailed(gate.blockers[0]?.detail ?? "You are not eligible for this challenge.", {
      blockers: gate.blockers,
    });
  }

  // ---------------------------------------------------------------------
  // Target calibration. This is where the house model runs: the challenge's
  // price implies a hit rate, and the engine solves for the number that
  // produces it against this specific player's distribution.
  // ---------------------------------------------------------------------
  const game = await prisma.game.findUniqueOrThrow({ where: { id: challenge.gameId } });
  const houseConfig = resolveHouseConfig(game.houseConfig);
  const priors = await getPriors(challenge.gameId);
  const benchmarks = normaliseBenchmarks(rating.benchmarkStats);

  // Prefer the challenge's declared hit rate; otherwise derive it from price.
  const desiredJoint =
    challenge.targetWinProbability ??
    (challenge.entryFeeCents > ZERO && challenge.prizeCents > ZERO
      ? probabilityForMargin(
          Number(challenge.entryFeeCents),
          Number(challenge.prizeCents),
          challenge.houseMarginBps ?? houseConfig.targetMarginBps,
        )
      : undefined);

  const objectives = parseObjectives(challenge.objectives);
  const targets = resolveObjectives(objectives, benchmarks, rating.confidence, {
    desiredJointProbability: desiredJoint,
    priors,
    config: houseConfig,
  });

  const modelledWinProbability = jointWinProbability(targets, houseConfig.statCorrelation);
  const entryEconomics = economicsFor({
    entryFeeCents: Number(challenge.entryFeeCents),
    prizeCents: Number(challenge.prizeCents),
    winProbability: modelledWinProbability ?? 0,
  });

  const unresolvable = targets.filter((t) => t.target === null);
  if (unresolvable.length > 0) {
    throw eligibilityFailed(
      unresolvable[0].unresolvedReason ??
        "We need more verified matches from you before we can set a fair target.",
      { code: "insufficient_history", stats: unresolvable.map((u) => u.stat) },
    );
  }

  return prisma.$transaction(
    async (tx) => {
      const existing = await tx.challengeEntry.findUnique({
        where: { challengeId_userId: { challengeId: challenge.id, userId: params.userId } },
      });
      if (existing) throw conflict("You have already entered this challenge.");

      // Re-read under the transaction so two concurrent entries cannot both
      // see the last remaining slot.
      const fresh = await tx.challenge.findUniqueOrThrow({ where: { id: challenge.id } });
      if (fresh.entrantCount >= fresh.maxEntrants || fresh.status !== "OPEN") {
        throw conflict("This challenge just closed.");
      }

      const entry = await tx.challengeEntry.create({
        data: {
          challengeId: challenge.id,
          userId: params.userId,
          status: "RESERVED",
          entryFeeCents: challenge.entryFeeCents,
          skillRatingAtEntry: rating.rating,
          // Frozen so realised hit rate can later be reconciled against what
          // the model predicted — that comparison is how the model gets tuned.
          modelledWinProbability,
          expectedMarginBps: entryEconomics.marginBps,
          targets: targets as unknown as Prisma.InputJsonValue,
          ip: params.ip ?? null,
          deviceFingerprint: params.deviceFingerprint ?? null,
        },
      });

      let holdTransactionId: string | null = null;
      if (challenge.entryFeeCents > ZERO) {
        const posted = await holdEntryFee(
          {
            userId: params.userId,
            entryId: entry.id,
            amountCents: challenge.entryFeeCents,
            description: `Entry — ${challenge.title}`,
          },
          tx,
        );
        holdTransactionId = posted.id;
      }

      await tx.challenge.update({
        where: { id: challenge.id },
        data: { entrantCount: { increment: 1 } },
      });

      await audit(
        {
          actorId: params.userId,
          action: "challenge.enter",
          entityType: "ChallengeEntry",
          entityId: entry.id,
          summary: `Entered "${challenge.title}"`,
          after: {
            challengeId: challenge.id,
            entryFeeCents: Number(challenge.entryFeeCents),
            modelledWinProbability,
            expectedMarginBps: entryEconomics.marginBps,
          },
          ip: params.ip ?? null,
        },
        tx,
      );

      return { entry, targets, holdTransactionId, winProbability: modelledWinProbability };
    },
    { isolationLevel: "Serializable", timeout: 20_000 },
  );
}

/** Withdraws from a challenge before it locks. Full refund of the hold. */
export async function leaveChallenge(params: {
  userId: string;
  challengeId: string;
}): Promise<void> {
  const entry = await prisma.challengeEntry.findUnique({
    where: { challengeId_userId: { challengeId: params.challengeId, userId: params.userId } },
    include: { challenge: true },
  });
  if (!entry) throw notFound("You are not entered in this challenge.");
  if (entry.status !== "RESERVED" && entry.status !== "ACTIVE") {
    throw conflict("This entry can no longer be withdrawn.");
  }
  if (entry.challenge.status !== "OPEN") {
    throw conflict("Entries are locked — this challenge is already in progress.");
  }

  await prisma.$transaction(
    async (tx) => {
      if (entry.entryFeeCents > ZERO) {
        await refundEntryFee(
          {
            userId: params.userId,
            entryId: entry.id,
            amountCents: entry.entryFeeCents,
            reason: "Player withdrew before lock",
          },
          tx,
        );
      }
      await tx.challengeEntry.update({
        where: { id: entry.id },
        data: { status: "VOID", settledAt: new Date() },
      });
      await tx.challenge.update({
        where: { id: params.challengeId },
        data: { entrantCount: { decrement: 1 } },
      });
      await audit(
        {
          actorId: params.userId,
          action: "challenge.leave",
          entityType: "ChallengeEntry",
          entityId: entry.id,
          summary: `Withdrew from "${entry.challenge.title}" and was refunded`,
        },
        tx,
      );
    },
    { isolationLevel: "Serializable", timeout: 20_000 },
  );
}

/** Moves a challenge from OPEN to LOCKED — entries close, play begins. */
export async function lockChallenge(challengeId: string, actorId?: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const challenge = await tx.challenge.findUniqueOrThrow({ where: { id: challengeId } });
    if (challenge.status !== "OPEN") return;

    await tx.challenge.update({
      where: { id: challengeId },
      data: { status: "LOCKED", startsAt: challenge.startsAt ?? new Date() },
    });
    await tx.challengeEntry.updateMany({
      where: { challengeId, status: "RESERVED" },
      data: { status: "ACTIVE" },
    });
    await audit(
      {
        actorId: actorId ?? null,
        action: "challenge.lock",
        entityType: "Challenge",
        entityId: challengeId,
        summary: `Locked "${challenge.title}" with ${challenge.entrantCount} entrants`,
      },
      tx,
    );
  });

  const entries = await prisma.challengeEntry.findMany({
    where: { challengeId, status: "ACTIVE" },
    include: { challenge: { select: { title: true } } },
  });
  await Promise.all(
    entries.map((e) =>
      notify({
        userId: e.userId,
        type: "MATCH_STARTED",
        title: "Your challenge is live",
        body: `"${e.challenge.title}" has started. Play your match before the window closes.`,
        href: `/app/challenge/${challengeId}`,
      }),
    ),
  );
}

/**
 * Cancels a challenge and refunds every outstanding hold.
 * Used for operational faults and for challenges that expire unplayed.
 */
export async function cancelChallenge(params: {
  challengeId: string;
  reason: string;
  actorId?: string | null;
  status?: "CANCELLED" | "EXPIRED";
}): Promise<{ refunded: number }> {
  const result = await prisma.$transaction(
    async (tx) => {
      const challenge = await tx.challenge.findUniqueOrThrow({ where: { id: params.challengeId } });
      if (challenge.status === "SETTLED") throw conflict("Settled challenges cannot be cancelled.");

      const entries = await tx.challengeEntry.findMany({
        where: {
          challengeId: params.challengeId,
          status: { in: ["RESERVED", "ACTIVE", "SUBMITTED"] },
        },
      });

      for (const entry of entries) {
        if (entry.entryFeeCents > ZERO) {
          await refundEntryFee(
            {
              userId: entry.userId,
              entryId: entry.id,
              amountCents: entry.entryFeeCents,
              reason: params.reason,
            },
            tx,
          );
        }
        await tx.challengeEntry.update({
          where: { id: entry.id },
          data: { status: "VOID", settledAt: new Date() },
        });
      }

      await tx.challenge.update({
        where: { id: params.challengeId },
        data: { status: params.status ?? "CANCELLED", settledAt: new Date() },
      });

      await audit(
        {
          actorId: params.actorId ?? null,
          action: "challenge.cancel",
          entityType: "Challenge",
          entityId: params.challengeId,
          summary: `Cancelled "${challenge.title}" — ${entries.length} entries refunded`,
          reason: params.reason,
        },
        tx,
      );

      return { entries, title: challenge.title };
    },
    { isolationLevel: "Serializable", timeout: 30_000 },
  );

  await Promise.all(
    result.entries.map((e) =>
      notify({
        userId: e.userId,
        type: "SYSTEM",
        title: "Challenge cancelled — entry refunded",
        body: `"${result.title}" was cancelled (${params.reason}). Your entry fee is back in your wallet.`,
        href: "/app/wallet",
      }),
    ),
  );

  return { refunded: result.entries.length };
}

export type SettlementOutcome = {
  entryId: string;
  userId: string;
  won: boolean;
  score: number;
  placement: number | null;
  payoutCents: Cents;
};

/**
 * Settles a challenge.
 *
 * Every entry must already carry a verification decision — this function does
 * not judge results, it only moves money according to them. That separation is
 * deliberate: verification is reviewable and reversible, settlement is not.
 */
export async function settleChallenge(params: {
  challengeId: string;
  actorId?: string | null;
}): Promise<{ outcomes: SettlementOutcome[]; totalPaidCents: Cents } | null> {
  return withLock(`settle:${params.challengeId}`, 60_000, async () => {
    const settled = await prisma.$transaction(
      async (tx) => {
        const challenge = await tx.challenge.findUniqueOrThrow({
          where: { id: params.challengeId },
          include: { game: true },
        });
        if (challenge.status === "SETTLED") return null;
        if (challenge.status === "CANCELLED" || challenge.status === "EXPIRED") return null;

        const entries = await tx.challengeEntry.findMany({
          where: { challengeId: challenge.id, status: { in: ["ACTIVE", "SUBMITTED"] } },
          include: { verifications: { orderBy: { createdAt: "desc" }, take: 1 } },
        });

        const outcomes: SettlementOutcome[] = [];

        // 1. Capture every hold first. Entry fees become platform funds before
        //    any prize leaves the pool, so the pool can never pay out money it
        //    has not yet collected.
        for (const entry of entries) {
          if (entry.entryFeeCents > ZERO) {
            await captureEntryFee(
              {
                userId: entry.userId,
                entryId: entry.id,
                amountCents: entry.entryFeeCents,
                rakeBps: challenge.rakeBps,
              },
              tx,
            );
          }
        }

        // 2. Grade each entry from its verification decision.
        const graded = entries.map((entry) => {
          const verification = entry.verifications[0];
          const approved = verification?.status === "APPROVED";
          const achieved = (entry.achieved ?? {}) as Record<string, number>;
          const targets = (entry.targets ?? []) as unknown as ResolvedObjective[];
          const evaluation = evaluateObjectives(targets, achieved);
          return {
            entry,
            won: approved && evaluation.won,
            score: approved ? evaluation.score : 0,
            disqualified: verification?.status === "REJECTED",
          };
        });

        // 3. Allocate prizes by format.
        const allocations = allocatePrizes(challenge, graded);

        for (const { entry, won, score, disqualified } of graded) {
          const payout = allocations.get(entry.id) ?? ZERO;
          const placement = won || payout > ZERO ? allocations.placement.get(entry.id) ?? null : null;

          if (payout > ZERO) {
            await creditPrize(
              {
                userId: entry.userId,
                entryId: entry.id,
                amountCents: payout,
                description: `Prize — ${challenge.title}`,
              },
              tx,
            );
          }

          await tx.challengeEntry.update({
            where: { id: entry.id },
            data: {
              status: disqualified ? "DISQUALIFIED" : won || payout > ZERO ? "WON" : "LOST",
              payoutCents: payout,
              score,
              placement,
              settledAt: new Date(),
            },
          });

          outcomes.push({
            entryId: entry.id,
            userId: entry.userId,
            won: won || payout > ZERO,
            score,
            placement,
            payoutCents: payout,
          });
        }

        await tx.challenge.update({
          where: { id: challenge.id },
          data: { status: "SETTLED", settledAt: new Date() },
        });

        const totalPaid = outcomes.reduce((a, o) => a + o.payoutCents, ZERO);

        await audit(
          {
            actorId: params.actorId ?? null,
            action: "challenge.settle",
            entityType: "Challenge",
            entityId: challenge.id,
            summary: `Settled "${challenge.title}": ${outcomes.filter((o) => o.won).length}/${outcomes.length} winners, ${Number(totalPaid)} cents paid`,
            after: { totalPaidCents: Number(totalPaid), entrants: outcomes.length },
          },
          tx,
        );

        return { outcomes, totalPaidCents: totalPaid, title: challenge.title };
      },
      { isolationLevel: "Serializable", timeout: 60_000 },
    );

    if (!settled) return null;

    await Promise.all(
      settled.outcomes.map((o) =>
        o.payoutCents > ZERO
          ? notify({
              userId: o.userId,
              type: "PRIZE_CREDITED",
              title: "You won — prize credited",
              body: `Your prize from "${settled.title}" is in your wallet.`,
              href: "/app/wallet",
              data: { entryId: o.entryId, payoutCents: Number(o.payoutCents) },
            })
          : notify({
              userId: o.userId,
              type: "MATCH_COMPLETED",
              title: "Challenge settled",
              body: `"${settled.title}" is complete. You didn't hit the target this time.`,
              href: `/app/challenge/${params.challengeId}`,
            }),
      ),
    );

    return { outcomes: settled.outcomes, totalPaidCents: settled.totalPaidCents };
  });
}

type GradedEntry = {
  entry: ChallengeEntry;
  won: boolean;
  score: number;
  disqualified: boolean;
};

type Allocation = Map<string, Cents> & { placement: Map<string, number> };

/**
 * Prize allocation per format.
 *
 *   BENCHMARK    every entry that beat its own target gets the full prize.
 *                The pool is funded by all entries; the platform absorbs the
 *                variance, which is the point of a personalised target.
 *   HEAD_TO_HEAD highest score takes the pot (entries minus rake). A tie
 *                splits it evenly.
 *   TOURNAMENT   prize pool distributed by the challenge's prizeStructure.
 */
function allocatePrizes(challenge: Challenge, graded: GradedEntry[]): Allocation {
  const map = new Map<string, Cents>() as Allocation;
  map.placement = new Map<string, number>();

  const eligible = graded.filter((g) => !g.disqualified);

  if (challenge.format === "BENCHMARK") {
    for (const g of eligible) {
      if (g.won) {
        map.set(g.entry.id, challenge.prizeCents);
        map.placement.set(g.entry.id, 1);
      }
    }
    return map;
  }

  const pool = eligible.reduce((a, g) => a + g.entry.entryFeeCents, ZERO);
  const netPool = pool - applyBps(pool, challenge.rakeBps);

  if (challenge.format === "HEAD_TO_HEAD") {
    const contenders = eligible.filter((g) => g.score > 0);
    if (contenders.length === 0) return map;
    const best = Math.max(...contenders.map((g) => g.score));
    const winners = contenders.filter((g) => Math.abs(g.score - best) < 1e-9);
    const shares = splitByBps(netPool > ZERO ? netPool : challenge.prizeCents, winners.map(() => 1));
    winners.forEach((w, i) => {
      map.set(w.entry.id, shares[i]);
      map.placement.set(w.entry.id, 1);
    });
    return map;
  }

  // TOURNAMENT
  const structure = Array.isArray(challenge.prizeStructure)
    ? (challenge.prizeStructure as { place: number; pct: number }[])
    : [];
  const ranked = [...eligible].sort((a, b) => b.score - a.score || a.entry.joinedAt.getTime() - b.entry.joinedAt.getTime());

  ranked.forEach((g, i) => map.placement.set(g.entry.id, i + 1));

  if (structure.length === 0 || ranked.length === 0) return map;

  const payable = structure
    .filter((s) => s.place <= ranked.length)
    .sort((a, b) => a.place - b.place);
  if (payable.length === 0) return map;

  const basis = challenge.prizeCents > ZERO ? challenge.prizeCents : netPool;
  const shares = splitByBps(basis, payable.map((s) => s.pct));

  payable.forEach((s, i) => {
    const g = ranked[s.place - 1];
    // Only pay entries that actually scored — an unplayed slot forfeits.
    if (g && g.score > 0) map.set(g.entry.id, shares[i]);
  });

  return map;
}

/** Advances challenges whose windows have elapsed. Driven by the scheduler. */
export async function processExpiredChallenges(): Promise<{ locked: number; expired: number }> {
  const now = new Date();

  const toLock = await prisma.challenge.findMany({
    where: { status: "OPEN", startsAt: { not: null, lte: now } },
    select: { id: true },
  });
  for (const c of toLock) await lockChallenge(c.id);

  const toExpire = await prisma.challenge.findMany({
    where: { status: { in: ["OPEN", "LOCKED"] }, expiresAt: { lte: now } },
    select: { id: true, entrantCount: true },
  });

  let expired = 0;
  for (const c of toExpire) {
    const pending = await prisma.challengeEntry.count({
      where: { challengeId: c.id, status: { in: ["SUBMITTED"] } },
    });
    if (pending > 0) {
      // Results are in but unverified — hand it to the verification queue
      // rather than voiding entries players have already earned.
      await prisma.challenge.update({
        where: { id: c.id },
        data: { status: "AWAITING_VERIFICATION" },
      });
      continue;
    }
    await cancelChallenge({
      challengeId: c.id,
      reason: "Challenge window closed with no submitted results",
      status: "EXPIRED",
    });
    expired += 1;
  }

  return { locked: toLock.length, expired };
}

/**
 * Prices a challenge for one player *without* entering it.
 *
 * Powers the "here is your exact target and your honest odds" panel. Runs the
 * same code path as entry, so what the player is shown before paying is what
 * they get after — there is no second, friendlier model for marketing.
 */
export async function previewChallengeForUser(params: {
  userId: string;
  challengeId: string;
}): Promise<{
  targets: ResolvedObjective[];
  winProbability: number | null;
  economics: ReturnType<typeof economicsFor>;
  eligible: boolean;
  blockers: { code: string; label: string; detail: string }[];
  unresolved: string[];
} | null> {
  const challenge = await prisma.challenge.findFirst({
    where: { OR: [{ id: params.challengeId }, { slug: params.challengeId }], deletedAt: null },
    include: { game: true },
  });
  if (!challenge) return null;

  const user = await prisma.user.findUnique({ where: { id: params.userId } });
  if (!user) return null;

  const rating = await prisma.skillRating.findUnique({
    where: { userId_gameId: { userId: params.userId, gameId: challenge.gameId } },
  });

  const houseConfig = resolveHouseConfig(challenge.game.houseConfig);
  const benchmarks = rating ? normaliseBenchmarks(rating.benchmarkStats) : {};
  const priors = await getPriors(challenge.gameId);

  const desiredJoint =
    challenge.targetWinProbability ??
    (challenge.entryFeeCents > ZERO && challenge.prizeCents > ZERO
      ? probabilityForMargin(
          Number(challenge.entryFeeCents),
          Number(challenge.prizeCents),
          challenge.houseMarginBps ?? houseConfig.targetMarginBps,
        )
      : undefined);

  const targets = resolveObjectives(
    parseObjectives(challenge.objectives),
    benchmarks,
    rating?.confidence ?? 0,
    { desiredJointProbability: desiredJoint, priors, config: houseConfig },
  );

  const winProbability = jointWinProbability(targets, houseConfig.statCorrelation);

  const gate = await checkEntryEligibility({
    user,
    challenge,
    skillRating: rating
      ? { rating: rating.rating, tier: rating.tier, confidence: rating.confidence }
      : null,
  });

  return {
    targets,
    winProbability,
    economics: economicsFor({
      entryFeeCents: Number(challenge.entryFeeCents),
      prizeCents: Number(challenge.prizeCents),
      winProbability: winProbability ?? 0,
    }),
    eligible: gate.allowed,
    blockers: gate.blockers.map((b) => ({ code: b.code, label: b.label, detail: b.detail })),
    unresolved: targets.filter((t) => t.target === null).map((t) => t.stat),
  };
}

export async function getChallengeForUser(challengeId: string, userId: string | null) {
  const challenge = await prisma.challenge.findFirst({
    where: { OR: [{ id: challengeId }, { slug: challengeId }], deletedAt: null },
    include: {
      game: true,
      creator: { select: { id: true, profile: { select: { displayName: true, avatarUrl: true } } } },
      entries: {
        include: { user: { select: { id: true, profile: { select: { displayName: true, avatarUrl: true } } } } },
        orderBy: [{ score: "desc" }, { joinedAt: "asc" }],
        take: 50,
      },
      _count: { select: { entries: true } },
    },
  });
  if (!challenge) return null;

  const myEntry = userId ? challenge.entries.find((e) => e.userId === userId) ?? null : null;
  return { challenge, myEntry };
}
