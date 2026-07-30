import { execSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "@/lib/auth/password";
import { ensureSystemAccounts, ensureWallet, getSystemAccount, getWalletAccounts, postTransaction } from "@/lib/wallet/ledger";
import type { Prisma } from "@prisma/client";

/**
 * Integration-test harness.
 *
 * Runs against a real Postgres. The ledger's guarantees come from transactions,
 * unique constraints and serialisable isolation — none of which a mock would
 * exercise, so testing them without a database would prove nothing.
 */

export const prisma = new PrismaClient();

let migrated = false;

/** Applies migrations once per test run. */
export function ensureSchema(): void {
  if (migrated) return;
  execSync("npx prisma migrate deploy", {
    stdio: "pipe",
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
  });
  migrated = true;
}

/** Wipes every table. Order matters: children before parents. */
export async function resetDatabase(): Promise<void> {
  await prisma.$transaction([
    prisma.ledgerEntry.deleteMany(),
    prisma.ledgerTransaction.deleteMany(),
    prisma.ledgerAccount.deleteMany(),
    prisma.wallet.deleteMany(),
    prisma.verificationEvidence.deleteMany(),
    prisma.verificationCase.deleteMany(),
    prisma.skillRatingEvent.deleteMany(),
    prisma.matchResult.deleteMany(),
    prisma.skillRating.deleteMany(),
    prisma.challengeEntry.deleteMany(),
    prisma.challenge.deleteMany(),
    prisma.gameAccount.deleteMany(),
    prisma.withdrawalRequest.deleteMany(),
    prisma.fraudFlag.deleteMany(),
    prisma.riskProfile.deleteMany(),
    prisma.referral.deleteMany(),
    prisma.partner.deleteMany(),
    prisma.notification.deleteMany(),
    prisma.ticketMessage.deleteMany(),
    prisma.supportTicket.deleteMany(),
    prisma.deviceFingerprint.deleteMany(),
    prisma.consent.deleteMany(),
    prisma.session.deleteMany(),
    prisma.auditLog.deleteMany(),
    prisma.userProfile.deleteMany(),
    prisma.user.deleteMany(),
    prisma.game.deleteMany(),
    prisma.promoCampaign.deleteMany(),
    prisma.cmsBlock.deleteMany(),
    prisma.jurisdictionRule.deleteMany(),
    prisma.platformSetting.deleteMany(),
    prisma.webhookEvent.deleteMany(),
  ]);
  await ensureSystemAccounts(prisma);
}

let counter = 0;

export async function makeUser(
  overrides: Partial<Prisma.UserCreateInput> & { depositCents?: number } = {},
) {
  // Captured before any await: reading the shared counter afterwards lets two
  // concurrent makeUser() calls observe the same value and collide on the
  // unique displayName.
  const n = (counter += 1);
  const { depositCents, ...rest } = overrides;

  const user = await prisma.user.create({
    data: {
      email: `player${n}-${Date.now()}@test.local`,
      passwordHash: await hashPassword("TestPassword2026!"),
      status: "ACTIVE",
      onboardingStep: "COMPLETE",
      dateOfBirth: new Date("1996-01-01"),
      countryCode: "GB",
      kycStatus: "APPROVED",
      termsAcceptedAt: new Date(),
      emailVerifiedAt: new Date(),
      // Old enough to clear the first-withdrawal account-age gate.
      createdAt: new Date(Date.now() - 30 * 86_400_000),
      profile: { create: { displayName: `Player${n}x${Math.random().toString(36).slice(2, 8)}` } },
      ...rest,
    },
  });

  await ensureWallet(user.id, prisma);
  if (depositCents && depositCents > 0) await deposit(user.id, depositCents);

  return user;
}

/** Credits a wallet through a real balanced posting, not a raw update. */
export async function deposit(userId: string, amountCents: number): Promise<void> {
  const accounts = await getWalletAccounts(userId, prisma);
  const gateway = await getSystemAccount("SYSTEM_PAYMENT_GATEWAY", prisma);

  await postTransaction(
    {
      type: "DEPOSIT",
      description: "Test deposit",
      idempotencyKey: `deposit:test_${userId}_${Date.now()}_${Math.random()}`,
      lines: [
        { accountId: gateway.id, amountCents: -BigInt(amountCents), memo: "Funds in" },
        { accountId: accounts.available, amountCents: BigInt(amountCents), memo: "Deposit" },
      ],
    },
    prisma,
  );

  await prisma.wallet.update({
    where: { id: accounts.walletId },
    data: { lifetimeDepositsCents: { increment: BigInt(amountCents) } },
  });
}

export async function makeGame(overrides: Partial<Prisma.GameCreateInput> = {}) {
  const n = (counter += 1);
  return prisma.game.create({
    data: {
      slug: `test-game-${n}-${Math.random().toString(36).slice(2, 8)}`,
      name: `Test Game ${n}`,
      publisher: "Test Publisher",
      connector: "riot",
      shortDesc: "A title used by the integration suite.",
      platforms: ["pc"],
      statKeys: ["kills", "deaths", "assists", "damage", "headshotPct"],
      isActive: true,
      ...overrides,
    },
  });
}

export async function makeChallenge(
  gameId: string,
  overrides: Partial<Prisma.ChallengeUncheckedCreateInput> = {},
) {
  const n = (counter += 1);
  return prisma.challenge.create({
    data: {
      slug: `test-challenge-${n}-${Math.random().toString(36).slice(2, 8)}`,
      gameId,
      title: `Test Challenge ${n}`,
      description: "An integration-test challenge.",
      format: "BENCHMARK",
      status: "OPEN",
      entryFeeCents: 500n,
      prizeCents: 2000n,
      rakeBps: 1000,
      difficulty: 3,
      maxEntrants: 1,
      objectives: [{ stat: "kills", op: "gte", benchmarkMultiplier: 1.1, weight: 1 }],
      expiresAt: new Date(Date.now() + 86_400_000),
      ...overrides,
    },
  });
}

/**
 * Links a game account and imports enough synthetic history to establish a
 * rating — the state a player must reach before they can enter anything paid.
 */
export async function linkAndRate(userId: string, gameId: string, matches = 20) {
  const { completeLink } = await import("@/lib/games/linking");
  // The handle determines the connector's external id, and a game account may
  // only belong to one user — so this has to be unique per call, not per ms.
  const n = (counter += 1);
  const result = await completeLink({
    userId,
    gameId,
    credential: `TestHandle${n}x${Math.random().toString(36).slice(2, 10)}`,
  });
  if (result.synced < matches) {
    const { syncMatches } = await import("@/lib/games/linking");
    await syncMatches({ userId, gameAccountId: result.account.id, limit: matches });
  }
  return result.account;
}

/**
 * Creates a real ChallengeEntry and returns its id.
 *
 * `LedgerTransaction.entryId` is a genuine foreign key, so ledger tests need a
 * row that exists rather than a synthetic string — which is the point: the
 * database, not convention, is what stops a posting referencing a phantom entry.
 */
export async function makeEntry(
  userId: string,
  opts: { entryFeeCents?: number; challengeId?: string } = {},
): Promise<string> {
  let challengeId = opts.challengeId;
  if (!challengeId) {
    const game = await makeGame();
    const challenge = await makeChallenge(game.id, {
      entryFeeCents: BigInt(opts.entryFeeCents ?? 500),
    });
    challengeId = challenge.id;
  }

  const entry = await prisma.challengeEntry.create({
    data: {
      challengeId,
      userId,
      status: "RESERVED",
      entryFeeCents: BigInt(opts.entryFeeCents ?? 500),
      targets: [],
    },
  });
  return entry.id;
}

/** Asserts the global ledger invariant: every transaction sums to zero. */
export async function assertLedgerBalanced(): Promise<void> {
  const imbalanced = await prisma.$queryRaw<{ id: string; drift: bigint }[]>`
    SELECT t.id, SUM(e."amountCents")::bigint AS drift
    FROM ledger_transactions t
    JOIN ledger_entries e ON e."transactionId" = t.id
    GROUP BY t.id
    HAVING SUM(e."amountCents") <> 0
  `;
  if (imbalanced.length > 0) {
    throw new Error(
      `Ledger imbalance: ${imbalanced.map((t) => `${t.id} off by ${t.drift}`).join(", ")}`,
    );
  }
}

/** Asserts cached balances match the sum of raw entries. */
export async function assertBalancesReconcile(): Promise<void> {
  const drifted = await prisma.$queryRaw<{ id: string; cached: bigint; actual: bigint }[]>`
    SELECT a.id, a."balanceCents" AS cached, COALESCE(SUM(e."amountCents"), 0)::bigint AS actual
    FROM ledger_accounts a
    LEFT JOIN ledger_entries e ON e."accountId" = a.id
    GROUP BY a.id, a."balanceCents"
    HAVING a."balanceCents" <> COALESCE(SUM(e."amountCents"), 0)
  `;
  if (drifted.length > 0) {
    throw new Error(
      `Cached balance drift: ${drifted.map((a) => `${a.id} cached ${a.cached} vs actual ${a.actual}`).join(", ")}`,
    );
  }
}

/** Total money the platform owes players. Must never be created from nothing. */
export async function totalPlayerLiability(): Promise<bigint> {
  const result = await prisma.ledgerAccount.aggregate({
    where: { walletId: { not: null } },
    _sum: { balanceCents: true },
  });
  return result._sum.balanceCents ?? 0n;
}

export async function walletOf(userId: string) {
  const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId } });
  return {
    available: wallet.availableCents,
    reserved: wallet.reservedCents,
    pending: wallet.pendingCents,
    total: wallet.availableCents + wallet.reservedCents + wallet.pendingCents,
  };
}
