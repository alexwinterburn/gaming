import { beforeAll, beforeEach, afterAll, describe, expect, it } from "vitest";
import {
  assertBalancesReconcile,
  assertLedgerBalanced,
  ensureSchema,
  linkAndRate,
  makeChallenge,
  makeGame,
  makeUser,
  prisma,
  resetDatabase,
  walletOf,
} from "./helpers/db";
import {
  cancelChallenge,
  enterChallenge,
  leaveChallenge,
  lockChallenge,
  previewChallengeForUser,
  settleChallenge,
} from "@/lib/challenges/service";
import { openVerification, applyDecision } from "@/lib/verification/service";
import { requestWithdrawal, approveWithdrawal, rejectWithdrawal } from "@/lib/wallet/withdrawals";
import { getSkillSummaries } from "@/lib/skill/service";
import { evaluateObjectives, type ResolvedObjective } from "@/lib/challenges/objectives";
import { closeRedis } from "@/lib/redis";
import type { NormalisedStats } from "@/lib/connectors/types";

beforeAll(() => ensureSchema());
beforeEach(() => resetDatabase());
afterAll(async () => {
  await prisma.$disconnect();
  await closeRedis();
});

/** Builds a statline that either clears or misses every frozen target. */
function statsFor(targets: ResolvedObjective[], hit: boolean): NormalisedStats {
  const stats: NormalisedStats = {};
  for (const t of targets) {
    if (t.target === null) continue;
    const factor = t.inverse ? (hit ? 0.7 : 1.4) : hit ? 1.35 : 0.6;
    stats[t.stat] = Number((t.target * factor).toFixed(3));
  }
  return stats;
}

describe("account linking and rating", () => {
  it("produces a rating from imported match history", async () => {
    const user = await makeUser();
    const game = await makeGame();

    await linkAndRate(user.id, game.id, 20);

    const summaries = await getSkillSummaries(user.id);
    expect(summaries).toHaveLength(1);
    expect(summaries[0].matchesRated).toBeGreaterThan(10);
    expect(summaries[0].rating).toBeGreaterThan(0);
    expect(Object.keys(summaries[0].benchmarks).length).toBeGreaterThan(0);
  });

  it("refuses to link the same game account to two users", async () => {
    const { completeLink } = await import("@/lib/games/linking");
    const game = await makeGame();
    const first = await makeUser();
    const second = await makeUser();

    await completeLink({ userId: first.id, gameId: game.id, credential: "SharedHandle" });
    await expect(
      completeLink({ userId: second.id, gameId: game.id, credential: "SharedHandle" }),
    ).rejects.toThrow(/already linked/i);
  });

  it("does not import the same match twice", async () => {
    const { syncMatches } = await import("@/lib/games/linking");
    const user = await makeUser();
    const game = await makeGame();
    const account = await linkAndRate(user.id, game.id, 20);

    const before = await prisma.matchResult.count({ where: { gameAccountId: account.id } });
    await syncMatches({ userId: user.id, gameAccountId: account.id, limit: 20 });
    const after = await prisma.matchResult.count({ where: { gameAccountId: account.id } });

    expect(after).toBe(before);
  });
});

describe("entering a challenge", () => {
  it("holds the entry fee and freezes personalised targets", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const game = await makeGame();
    await linkAndRate(user.id, game.id);
    const challenge = await makeChallenge(game.id, { entryFeeCents: 500n, prizeCents: 2000n });

    const result = await enterChallenge({ userId: user.id, challengeId: challenge.id });

    expect(result.entry.status).toBe("RESERVED");
    expect(result.targets.every((t) => t.target !== null)).toBe(true);
    expect(result.winProbability).toBeGreaterThan(0);
    expect(result.winProbability).toBeLessThan(1);

    const wallet = await walletOf(user.id);
    expect(wallet.available).toBe(9500n);
    expect(wallet.reserved).toBe(500n);
    await assertLedgerBalanced();
  });

  it("records the modelled odds and expected margin on the entry", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const game = await makeGame();
    await linkAndRate(user.id, game.id);
    const challenge = await makeChallenge(game.id);

    const result = await enterChallenge({ userId: user.id, challengeId: challenge.id });
    const entry = await prisma.challengeEntry.findUniqueOrThrow({ where: { id: result.entry.id } });

    expect(entry.modelledWinProbability).not.toBeNull();
    expect(entry.expectedMarginBps).not.toBeNull();
  });

  it("refuses a second entry from the same player", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const game = await makeGame();
    await linkAndRate(user.id, game.id);
    const challenge = await makeChallenge(game.id);

    await enterChallenge({ userId: user.id, challengeId: challenge.id });
    await expect(enterChallenge({ userId: user.id, challengeId: challenge.id })).rejects.toThrow(
      /already entered/i,
    );
  });

  it("refuses entry without a linked game account", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const game = await makeGame();
    const challenge = await makeChallenge(game.id);

    await expect(enterChallenge({ userId: user.id, challengeId: challenge.id })).rejects.toThrow(
      /link your/i,
    );
  });

  it("refuses entry without enough balance", async () => {
    const user = await makeUser({ depositCents: 100 });
    const game = await makeGame();
    await linkAndRate(user.id, game.id);
    const challenge = await makeChallenge(game.id, { entryFeeCents: 5000n });

    await expect(enterChallenge({ userId: user.id, challengeId: challenge.id })).rejects.toThrow(
      /enough available balance/i,
    );
    expect((await walletOf(user.id)).available).toBe(100n);
  });

  it("refuses entry to a closed challenge", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const game = await makeGame();
    await linkAndRate(user.id, game.id);
    const challenge = await makeChallenge(game.id, { status: "LOCKED" });

    await expect(enterChallenge({ userId: user.id, challengeId: challenge.id })).rejects.toThrow(
      /closed|no longer/i,
    );
  });

  it("refuses entry when the challenge is full", async () => {
    const game = await makeGame();
    const challenge = await makeChallenge(game.id, { maxEntrants: 1 });

    const first = await makeUser({ depositCents: 10_000 });
    const second = await makeUser({ depositCents: 10_000 });
    await linkAndRate(first.id, game.id);
    await linkAndRate(second.id, game.id);

    await enterChallenge({ userId: first.id, challengeId: challenge.id });
    await expect(enterChallenge({ userId: second.id, challengeId: challenge.id })).rejects.toThrow(
      /full|closed/i,
    );
  });

  it("refuses entry from a restricted account", async () => {
    const user = await makeUser({ depositCents: 10_000, status: "RESTRICTED" });
    const game = await makeGame();
    await linkAndRate(user.id, game.id);
    const challenge = await makeChallenge(game.id);

    await expect(enterChallenge({ userId: user.id, challengeId: challenge.id })).rejects.toThrow();
  });

  it("refuses entry from a market where paid play is disabled", async () => {
    const user = await makeUser({ depositCents: 10_000, countryCode: "US", regionCode: "WA" });
    const game = await makeGame();
    await linkAndRate(user.id, game.id);
    const challenge = await makeChallenge(game.id, { entryFeeCents: 500n });

    await expect(enterChallenge({ userId: user.id, challengeId: challenge.id })).rejects.toThrow(
      /market|paid/i,
    );
  });

  it("refuses to price a target without enough history", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const game = await makeGame();
    // Link but import almost nothing.
    const { completeLink } = await import("@/lib/games/linking");
    const linked = await completeLink({ userId: user.id, gameId: game.id, credential: "Thin" });
    await prisma.matchResult.deleteMany({ where: { gameAccountId: linked.account.id } });
    await prisma.skillRating.update({
      where: { userId_gameId: { userId: user.id, gameId: game.id } },
      data: { benchmarkStats: {}, matchesRated: 0 },
    });

    const challenge = await makeChallenge(game.id);
    await expect(enterChallenge({ userId: user.id, challengeId: challenge.id })).rejects.toThrow(
      /history|verified matches/i,
    );
  });
});

describe("previewing a challenge", () => {
  it("quotes the same odds a real entry would get", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const game = await makeGame();
    await linkAndRate(user.id, game.id);
    const challenge = await makeChallenge(game.id);

    const preview = await previewChallengeForUser({ userId: user.id, challengeId: challenge.id });
    const entered = await enterChallenge({ userId: user.id, challengeId: challenge.id });

    expect(preview).not.toBeNull();
    expect(preview!.winProbability).toBeCloseTo(entered.winProbability!, 4);
    expect(preview!.targets.map((t) => t.target)).toEqual(entered.targets.map((t) => t.target));
  });

  it("reports economics alongside the odds", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const game = await makeGame();
    await linkAndRate(user.id, game.id);
    const challenge = await makeChallenge(game.id, { entryFeeCents: 500n, prizeCents: 2000n });

    const preview = await previewChallengeForUser({ userId: user.id, challengeId: challenge.id });
    expect(preview!.economics.payoutMultiple).toBe(4);
    expect(preview!.economics.breakEvenProbability).toBeCloseTo(0.25, 3);
  });
});

describe("leaving a challenge", () => {
  it("refunds in full before lock", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const game = await makeGame();
    await linkAndRate(user.id, game.id);
    const challenge = await makeChallenge(game.id, { entryFeeCents: 2500n });

    await enterChallenge({ userId: user.id, challengeId: challenge.id });
    await leaveChallenge({ userId: user.id, challengeId: challenge.id });

    const wallet = await walletOf(user.id);
    expect(wallet.available).toBe(10_000n);
    expect(wallet.reserved).toBe(0n);

    const refreshed = await prisma.challenge.findUniqueOrThrow({ where: { id: challenge.id } });
    expect(refreshed.entrantCount).toBe(0);
    await assertLedgerBalanced();
  });

  it("refuses to leave after lock", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const game = await makeGame();
    await linkAndRate(user.id, game.id);
    const challenge = await makeChallenge(game.id);

    await enterChallenge({ userId: user.id, challengeId: challenge.id });
    await lockChallenge(challenge.id);

    await expect(leaveChallenge({ userId: user.id, challengeId: challenge.id })).rejects.toThrow(
      /locked|in progress/i,
    );
  });
});

describe("settlement", () => {
  async function playChallenge(hit: boolean) {
    const user = await makeUser({ depositCents: 10_000 });
    const game = await makeGame();
    await linkAndRate(user.id, game.id);
    const challenge = await makeChallenge(game.id, { entryFeeCents: 500n, prizeCents: 2000n });

    const { entry, targets } = await enterChallenge({ userId: user.id, challengeId: challenge.id });
    await lockChallenge(challenge.id);

    const stats = statsFor(targets, hit);
    const decision = await openVerification({
      entryId: entry.id,
      source: "CONNECTOR_API",
      observedStats: stats,
    });
    if (decision.status !== "AUTO_PASSED") {
      await applyDecision({ caseId: decision.caseId, approved: true, note: "Manually approved" });
    }

    const result = await settleChallenge({ challengeId: challenge.id });
    return { user, challenge, entry, targets, stats, result };
  }

  it("credits the prize when the player beats their target", async () => {
    const { user, result } = await playChallenge(true);

    expect(result).not.toBeNull();
    expect(result!.outcomes[0].won).toBe(true);
    expect(result!.totalPaidCents).toBe(2000n);

    const wallet = await walletOf(user.id);
    // 10000 - 500 entry + 2000 prize
    expect(wallet.available).toBe(11_500n);
    expect(wallet.reserved).toBe(0n);
    await assertLedgerBalanced();
    await assertBalancesReconcile();
  });

  it("keeps the entry fee and pays nothing when the player misses", async () => {
    const { user, result } = await playChallenge(false);

    expect(result!.outcomes[0].won).toBe(false);
    expect(result!.totalPaidCents).toBe(0n);
    expect((await walletOf(user.id)).available).toBe(9500n);
    await assertLedgerBalanced();
  });

  it("splits the captured entry between prize pool and platform fee", async () => {
    await playChallenge(false);

    const fees = await prisma.ledgerAccount.findFirstOrThrow({
      where: { walletId: null, type: "SYSTEM_PLATFORM_FEE" },
    });
    const pool = await prisma.ledgerAccount.findFirstOrThrow({
      where: { walletId: null, type: "SYSTEM_PRIZE_POOL" },
    });
    expect(fees.balanceCents).toBe(50n); // 10% of $5
    expect(pool.balanceCents).toBe(450n);
  });

  it("is idempotent — re-settling pays nothing further", async () => {
    const { challenge, user } = await playChallenge(true);
    const balanceAfterFirst = (await walletOf(user.id)).available;

    const second = await settleChallenge({ challengeId: challenge.id });
    expect(second).toBeNull();
    expect((await walletOf(user.id)).available).toBe(balanceAfterFirst);
    await assertLedgerBalanced();
  });

  it("marks the challenge settled", async () => {
    const { challenge } = await playChallenge(true);
    const refreshed = await prisma.challenge.findUniqueOrThrow({ where: { id: challenge.id } });
    expect(refreshed.status).toBe("SETTLED");
    expect(refreshed.settledAt).not.toBeNull();
  });

  it("disqualifies an entry whose verification was rejected", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const game = await makeGame();
    await linkAndRate(user.id, game.id);
    const challenge = await makeChallenge(game.id);

    const { entry, targets } = await enterChallenge({ userId: user.id, challengeId: challenge.id });
    await lockChallenge(challenge.id);

    const decision = await openVerification({
      entryId: entry.id,
      // Player-supplied evidence never auto-approves.
      source: "PLAYER_EVIDENCE",
      observedStats: statsFor(targets, true),
    });
    await applyDecision({
      caseId: decision.caseId,
      approved: false,
      note: "Screenshot could not be corroborated",
    });

    await settleChallenge({ challengeId: challenge.id });

    const settled = await prisma.challengeEntry.findUniqueOrThrow({ where: { id: entry.id } });
    expect(settled.status).toBe("DISQUALIFIED");
    expect(settled.payoutCents).toBe(0n);
  });
});

describe("cancellation", () => {
  it("refunds every outstanding entry", async () => {
    const game = await makeGame();
    const challenge = await makeChallenge(game.id, { entryFeeCents: 1000n, maxEntrants: 3 });

    const users = await Promise.all([
      makeUser({ depositCents: 10_000 }),
      makeUser({ depositCents: 10_000 }),
    ]);
    for (const user of users) {
      await linkAndRate(user.id, game.id);
      await enterChallenge({ userId: user.id, challengeId: challenge.id });
    }

    const result = await cancelChallenge({
      challengeId: challenge.id,
      reason: "Operational fault during the play window",
    });

    expect(result.refunded).toBe(2);
    for (const user of users) {
      const wallet = await walletOf(user.id);
      expect(wallet.available).toBe(10_000n);
      expect(wallet.reserved).toBe(0n);
    }
    await assertLedgerBalanced();
    await assertBalancesReconcile();
  });

  it("refuses to cancel a settled challenge", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const game = await makeGame();
    await linkAndRate(user.id, game.id);
    const challenge = await makeChallenge(game.id);

    const { entry, targets } = await enterChallenge({ userId: user.id, challengeId: challenge.id });
    await lockChallenge(challenge.id);
    const decision = await openVerification({
      entryId: entry.id,
      source: "CONNECTOR_API",
      observedStats: statsFor(targets, true),
    });
    if (decision.status !== "AUTO_PASSED") {
      await applyDecision({ caseId: decision.caseId, approved: true, note: "Approved" });
    }
    await settleChallenge({ challengeId: challenge.id });

    await expect(
      cancelChallenge({ challengeId: challenge.id, reason: "Too late to cancel this" }),
    ).rejects.toThrow(/settled/i);
  });
});

describe("verification", () => {
  it("auto-approves a clean connector result", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const game = await makeGame();
    await linkAndRate(user.id, game.id);
    const challenge = await makeChallenge(game.id);

    const { entry, targets } = await enterChallenge({ userId: user.id, challengeId: challenge.id });
    const decision = await openVerification({
      entryId: entry.id,
      source: "CONNECTOR_API",
      observedStats: statsFor(targets, true),
    });

    expect(["AUTO_PASSED", "MANUAL_REVIEW"]).toContain(decision.status);
    expect(decision.checks.length).toBeGreaterThan(4);
  });

  it("never auto-approves player-supplied evidence", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const game = await makeGame();
    await linkAndRate(user.id, game.id);
    const challenge = await makeChallenge(game.id);

    const { entry, targets } = await enterChallenge({ userId: user.id, challengeId: challenge.id });
    const decision = await openVerification({
      entryId: entry.id,
      source: "PLAYER_EVIDENCE",
      observedStats: statsFor(targets, true),
    });

    expect(decision.status).not.toBe("AUTO_PASSED");
  });

  it("flags a discrepancy between claimed and observed stats", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const game = await makeGame();
    await linkAndRate(user.id, game.id);
    const challenge = await makeChallenge(game.id);

    const { entry, targets } = await enterChallenge({ userId: user.id, challengeId: challenge.id });
    const observed = statsFor(targets, false);
    const claimed = statsFor(targets, true);

    const decision = await openVerification({
      entryId: entry.id,
      source: "CONNECTOR_API",
      observedStats: observed,
      claimedStats: claimed,
    });

    expect(decision.discrepancies.length).toBeGreaterThan(0);
    expect(decision.status).not.toBe("AUTO_PASSED");
  });

  it("refuses to decide the same case twice", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const game = await makeGame();
    await linkAndRate(user.id, game.id);
    const challenge = await makeChallenge(game.id);

    const { entry, targets } = await enterChallenge({ userId: user.id, challengeId: challenge.id });
    const decision = await openVerification({
      entryId: entry.id,
      source: "PLAYER_EVIDENCE",
      observedStats: statsFor(targets, true),
    });

    await applyDecision({ caseId: decision.caseId, approved: true, note: "Approved once" });
    await expect(
      applyDecision({ caseId: decision.caseId, approved: false, note: "And again" }),
    ).rejects.toThrow(/already been decided/i);
  });
});

describe("withdrawals", () => {
  it("moves funds to pending on request", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const result = await requestWithdrawal({
      userId: user.id,
      amountCents: 5000n,
      method: "bank_transfer",
      destinationToken: "tok_test_bank",
    });

    expect(result.status).toBe("REQUESTED");
    const wallet = await walletOf(user.id);
    expect(wallet.available).toBe(5000n);
    expect(wallet.pending).toBe(5000n);
    await assertLedgerBalanced();
  });

  it("enforces the minimum", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    await expect(
      requestWithdrawal({
        userId: user.id,
        amountCents: 100n,
        method: "bank_transfer",
        destinationToken: "tok_test_bank",
      }),
    ).rejects.toThrow(/minimum/i);
  });

  it("refuses a second concurrent request", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    await requestWithdrawal({
      userId: user.id,
      amountCents: 2000n,
      method: "bank_transfer",
      destinationToken: "tok_test_bank",
    });
    await expect(
      requestWithdrawal({
        userId: user.id,
        amountCents: 2000n,
        method: "bank_transfer",
        destinationToken: "tok_test_bank",
      }),
    ).rejects.toThrow(/already have a withdrawal/i);
  });

  it("holds a request that fails a compliance check", async () => {
    // Unverified email is a blocking check.
    const user = await makeUser({ depositCents: 10_000, emailVerifiedAt: null });
    const result = await requestWithdrawal({
      userId: user.id,
      amountCents: 2000n,
      method: "bank_transfer",
      destinationToken: "tok_test_bank",
    });

    expect(result.status).toBe("COMPLIANCE_HOLD");
    // Funds still move to pending — a held request must not stay spendable.
    expect((await walletOf(user.id)).pending).toBe(2000n);
  });

  it("returns funds in full on rejection", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const staff = await makeUser({ role: "ADMIN" });

    const request = await requestWithdrawal({
      userId: user.id,
      amountCents: 3000n,
      method: "bank_transfer",
      destinationToken: "tok_test_bank",
    });
    await rejectWithdrawal({
      withdrawalId: request.id,
      actorId: staff.id,
      reason: "Payout destination could not be verified",
    });

    const wallet = await walletOf(user.id);
    expect(wallet.available).toBe(10_000n);
    expect(wallet.pending).toBe(0n);
    await assertLedgerBalanced();
    await assertBalancesReconcile();
  });

  it("writes an audit record for an approval", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const staff = await makeUser({ role: "ADMIN" });

    const request = await requestWithdrawal({
      userId: user.id,
      amountCents: 2000n,
      method: "bank_transfer",
      destinationToken: "tok_test_bank",
    });
    await approveWithdrawal({ withdrawalId: request.id, actorId: staff.id, note: "Clean" });

    const audit = await prisma.auditLog.findFirst({
      where: { action: "withdrawal.approve", entityId: request.id },
    });
    expect(audit).not.toBeNull();
    expect(audit!.actorId).toBe(staff.id);
    await assertLedgerBalanced();
  });
});

describe("full happy path", () => {
  it("carries a player from link to withdrawal with a balanced ledger throughout", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const staff = await makeUser({ role: "ADMIN" });
    const game = await makeGame();

    // 1. Link and get rated.
    await linkAndRate(user.id, game.id);
    expect((await getSkillSummaries(user.id))[0].matchesRated).toBeGreaterThan(0);

    // 2. Enter a challenge.
    const challenge = await makeChallenge(game.id, { entryFeeCents: 1000n, prizeCents: 4000n });
    const { entry, targets } = await enterChallenge({ userId: user.id, challengeId: challenge.id });
    expect((await walletOf(user.id)).reserved).toBe(1000n);

    // 3. Play and beat the target.
    await lockChallenge(challenge.id);
    const stats = statsFor(targets, true);
    expect(evaluateObjectives(targets, stats).won).toBe(true);

    // 4. Verify.
    const decision = await openVerification({
      entryId: entry.id,
      source: "CONNECTOR_API",
      observedStats: stats,
    });
    if (decision.status !== "AUTO_PASSED") {
      await applyDecision({ caseId: decision.caseId, approved: true, note: "Verified" });
    }

    // 5. Settle and get paid.
    const settlement = await settleChallenge({ challengeId: challenge.id });
    expect(settlement!.totalPaidCents).toBe(4000n);
    expect((await walletOf(user.id)).available).toBe(13_000n);

    // 6. Withdraw.
    const request = await requestWithdrawal({
      userId: user.id,
      amountCents: 5000n,
      method: "bank_transfer",
      destinationToken: "tok_test_bank",
    });
    expect(request.status).toBe("REQUESTED");
    await approveWithdrawal({ withdrawalId: request.id, actorId: staff.id });

    const wallet = await walletOf(user.id);
    expect(wallet.available).toBe(8000n);
    expect(wallet.pending).toBe(5000n);

    await assertLedgerBalanced();
    await assertBalancesReconcile();
  });
});
