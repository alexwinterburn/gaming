import { beforeAll, beforeEach, afterAll, describe, expect, it } from "vitest";
import {
  assertBalancesReconcile,
  assertLedgerBalanced,
  ensureSchema,
  makeEntry,
  makeUser,
  prisma,
  resetDatabase,
  totalPlayerLiability,
  walletOf,
} from "./helpers/db";
import {
  findImbalancedTransactions,
  getSystemAccount,
  getWalletAccounts,
  postTransaction,
  reconcileAccount,
  reverseTransaction,
} from "@/lib/wallet/ledger";
import {
  adjustBalance,
  captureEntryFee,
  creditDeposit,
  creditPrize,
  getTransactionHistory,
  holdEntryFee,
  refundEntryFee,
  setWalletFrozen,
} from "@/lib/wallet/service";
import { closeRedis } from "@/lib/redis";

beforeAll(() => ensureSchema());
beforeEach(() => resetDatabase());
afterAll(async () => {
  await prisma.$disconnect();
  await closeRedis();
});

describe("ledger invariants", () => {
  it("refuses a transaction whose entries do not sum to zero", async () => {
    const user = await makeUser();
    const accounts = await getWalletAccounts(user.id, prisma);
    const gateway = await getSystemAccount("SYSTEM_PAYMENT_GATEWAY", prisma);

    await expect(
      postTransaction(
        {
          type: "DEPOSIT",
          description: "Unbalanced",
          idempotencyKey: `bad-${Date.now()}`,
          lines: [
            { accountId: gateway.id, amountCents: -1000n },
            { accountId: accounts.available, amountCents: 900n },
          ],
        },
        prisma,
      ),
    ).rejects.toThrow(/do not balance/i);

    await assertLedgerBalanced();
  });

  it("refuses a single-sided transaction", async () => {
    const user = await makeUser();
    const accounts = await getWalletAccounts(user.id, prisma);
    await expect(
      postTransaction(
        {
          type: "ADJUSTMENT",
          description: "One legged",
          idempotencyKey: `single-${Date.now()}`,
          lines: [{ accountId: accounts.available, amountCents: 1000n }],
        },
        prisma,
      ),
    ).rejects.toThrow(/at least two entries/i);
  });

  it("refuses zero-value entries", async () => {
    const user = await makeUser();
    const accounts = await getWalletAccounts(user.id, prisma);
    const gateway = await getSystemAccount("SYSTEM_PAYMENT_GATEWAY", prisma);
    await expect(
      postTransaction(
        {
          type: "ADJUSTMENT",
          description: "Zero value",
          idempotencyKey: `zero-${Date.now()}`,
          lines: [
            { accountId: gateway.id, amountCents: 0n },
            { accountId: accounts.available, amountCents: 0n },
          ],
        },
        prisma,
      ),
    ).rejects.toThrow(/zero-value/i);
  });

  it("is idempotent on the idempotency key", async () => {
    const user = await makeUser();
    const key = `deposit:idem-${Date.now()}`;

    const first = await creditDeposit({
      userId: user.id,
      amountCents: 5000n,
      externalRef: key,
    });
    const second = await creditDeposit({
      userId: user.id,
      amountCents: 5000n,
      externalRef: key,
    });

    expect(second.idempotent).toBe(true);
    expect(second.id).toBe(first.id);
    // The replay must not double-credit.
    expect((await walletOf(user.id)).available).toBe(5000n);
    await assertBalancesReconcile();
  });

  it("prevents a user account going negative", async () => {
    const user = await makeUser({ depositCents: 1000 });
    await expect(
      holdEntryFee({
        userId: user.id,
        entryId: await makeEntry(user.id),
        amountCents: 5000n,
        description: "Too expensive",
      }),
    ).rejects.toThrow(/enough available balance/i);

    // The failed attempt must leave nothing behind.
    expect((await walletOf(user.id)).available).toBe(1000n);
    await assertLedgerBalanced();
    await assertBalancesReconcile();
  });

  it("lets system accounts run negative — they are the counterparty", async () => {
    const user = await makeUser();
    await creditPrize({
      userId: user.id,
      entryId: await makeEntry(user.id),
      amountCents: 5000n,
      description: "Prize from an empty pool",
    });

    const pool = await prisma.ledgerAccount.findFirstOrThrow({
      where: { walletId: null, type: "SYSTEM_PRIZE_POOL" },
    });
    expect(pool.balanceCents).toBe(-5000n);
    expect((await walletOf(user.id)).available).toBe(5000n);
    await assertLedgerBalanced();
  });

  it("keeps cached balances in step with raw entries", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    await holdEntryFee({
      userId: user.id,
      entryId: await makeEntry(user.id),
      amountCents: 2500n,
      description: "Hold",
    });
    await assertBalancesReconcile();

    const wallet = await walletOf(user.id);
    expect(wallet.available).toBe(7500n);
    expect(wallet.reserved).toBe(2500n);
    // A hold moves money between buckets; it never changes the total.
    expect(wallet.total).toBe(10_000n);
  });

  it("detects and repairs drift injected behind the ledger's back", async () => {
    const user = await makeUser({ depositCents: 5000 });
    const accounts = await getWalletAccounts(user.id, prisma);

    // Simulate corruption: change the cached balance without any entries.
    await prisma.ledgerAccount.update({
      where: { id: accounts.available },
      data: { balanceCents: 999_999n },
    });

    const result = await reconcileAccount(accounts.available, prisma);
    expect(result.drift).not.toBe(0n);
    expect(result.actual).toBe(5000n);
    await assertBalancesReconcile();
  });

  it("finds no imbalanced transactions in a healthy ledger", async () => {
    const user = await makeUser({ depositCents: 5000 });
    await holdEntryFee({
      userId: user.id,
      entryId: await makeEntry(user.id),
      amountCents: 1000n,
      description: "Hold",
    });
    expect(await findImbalancedTransactions(prisma)).toHaveLength(0);
  });
});

describe("entry fee lifecycle", () => {
  it("holds, captures and splits the rake correctly", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const entryId = await makeEntry(user.id, { entryFeeCents: 1000 });

    await holdEntryFee({ userId: user.id, entryId, amountCents: 1000n, description: "Entry" });
    expect((await walletOf(user.id)).reserved).toBe(1000n);

    await captureEntryFee({ userId: user.id, entryId, amountCents: 1000n, rakeBps: 1000 });

    const wallet = await walletOf(user.id);
    expect(wallet.reserved).toBe(0n);
    expect(wallet.available).toBe(9000n);

    const pool = await prisma.ledgerAccount.findFirstOrThrow({
      where: { walletId: null, type: "SYSTEM_PRIZE_POOL" },
    });
    const fees = await prisma.ledgerAccount.findFirstOrThrow({
      where: { walletId: null, type: "SYSTEM_PLATFORM_FEE" },
    });
    // 10% rake on $10 -> $1 fee, $9 to the pool.
    expect(fees.balanceCents).toBe(100n);
    expect(pool.balanceCents).toBe(900n);
    await assertLedgerBalanced();
  });

  it("refunds a hold in full with no fee", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const entryId = await makeEntry(user.id, { entryFeeCents: 2500 });

    await holdEntryFee({ userId: user.id, entryId, amountCents: 2500n, description: "Entry" });
    await refundEntryFee({ userId: user.id, entryId, amountCents: 2500n, reason: "Withdrew" });

    const wallet = await walletOf(user.id);
    expect(wallet.available).toBe(10_000n);
    expect(wallet.reserved).toBe(0n);
    await assertLedgerBalanced();
  });

  it("credits a prize and tracks lifetime winnings", async () => {
    const user = await makeUser({ depositCents: 1000 });
    await creditPrize({
      userId: user.id,
      entryId: await makeEntry(user.id),
      amountCents: 5000n,
      description: "Prize",
    });

    expect((await walletOf(user.id)).available).toBe(6000n);
    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: user.id } });
    expect(wallet.lifetimeWinningsCents).toBe(5000n);
  });

  it("never creates money across a full entry cycle", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const entryId = await makeEntry(user.id, { entryFeeCents: 1000 });
    const before = await totalPlayerLiability();

    await holdEntryFee({ userId: user.id, entryId, amountCents: 1000n, description: "Entry" });
    expect(await totalPlayerLiability()).toBe(before);

    await captureEntryFee({ userId: user.id, entryId, amountCents: 1000n, rakeBps: 1000 });
    // Capture takes the fee out of player hands and into platform accounts.
    expect(await totalPlayerLiability()).toBe(before - 1000n);

    await assertLedgerBalanced();
    await assertBalancesReconcile();
  });
});

describe("reversals", () => {
  it("mirrors the original entries and marks it reversed", async () => {
    const user = await makeUser({ depositCents: 5000 });
    const posted = await creditPrize({
      userId: user.id,
      entryId: await makeEntry(user.id),
      amountCents: 2000n,
      description: "Prize to reverse",
    });
    expect((await walletOf(user.id)).available).toBe(7000n);

    await reverseTransaction(posted!.id, "Duplicate settlement", null, prisma);

    expect((await walletOf(user.id)).available).toBe(5000n);
    const original = await prisma.ledgerTransaction.findUniqueOrThrow({
      where: { id: posted!.id },
    });
    expect(original.status).toBe("REVERSED");
    await assertLedgerBalanced();
    await assertBalancesReconcile();
  });

  it("refuses to reverse the same transaction twice", async () => {
    const user = await makeUser({ depositCents: 5000 });
    const posted = await creditPrize({
      userId: user.id,
      entryId: await makeEntry(user.id),
      amountCents: 2000n,
      description: "Prize",
    });

    await reverseTransaction(posted!.id, "First", null, prisma);
    await expect(reverseTransaction(posted!.id, "Second", null, prisma)).rejects.toThrow(
      /already been reversed/i,
    );
  });
});

describe("manual adjustments", () => {
  it("credits with a reason and writes an audit record", async () => {
    const user = await makeUser();
    const staff = await makeUser({ role: "ADMIN" });

    await adjustBalance({
      userId: user.id,
      amountCents: 2500n,
      reason: "Goodwill credit for a late settlement",
      actorId: staff.id,
    });

    expect((await walletOf(user.id)).available).toBe(2500n);
    const audit = await prisma.auditLog.findFirst({
      where: { action: "wallet.adjust", actorId: staff.id },
    });
    expect(audit).not.toBeNull();
    expect(audit!.reason).toMatch(/goodwill/i);
  });

  it("can debit an account", async () => {
    const user = await makeUser({ depositCents: 5000 });
    const staff = await makeUser({ role: "ADMIN" });
    await adjustBalance({
      userId: user.id,
      amountCents: -1500n,
      reason: "Reversing a duplicate prize credit",
      actorId: staff.id,
    });
    expect((await walletOf(user.id)).available).toBe(3500n);
  });

  it("requires a substantive reason", async () => {
    const user = await makeUser();
    const staff = await makeUser({ role: "ADMIN" });
    await expect(
      adjustBalance({ userId: user.id, amountCents: 100n, reason: "oops", actorId: staff.id }),
    ).rejects.toThrow(/reason/i);
  });

  it("rejects a zero adjustment", async () => {
    const user = await makeUser();
    const staff = await makeUser({ role: "ADMIN" });
    await expect(
      adjustBalance({
        userId: user.id,
        amountCents: 0n,
        reason: "Nothing to see here",
        actorId: staff.id,
      }),
    ).rejects.toThrow(/cannot be zero/i);
  });

  it("cannot debit below zero", async () => {
    const user = await makeUser({ depositCents: 1000 });
    const staff = await makeUser({ role: "ADMIN" });
    await expect(
      adjustBalance({
        userId: user.id,
        amountCents: -5000n,
        reason: "Attempting to overdraw the account",
        actorId: staff.id,
      }),
    ).rejects.toThrow(/overdraw/i);
    expect((await walletOf(user.id)).available).toBe(1000n);
  });
});

describe("frozen wallets", () => {
  it("blocks new holds while frozen", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const staff = await makeUser({ role: "ADMIN" });

    await setWalletFrozen({
      userId: user.id,
      frozen: true,
      reason: "Account under review",
      actorId: staff.id,
    });

    await expect(
      holdEntryFee({
        userId: user.id,
        entryId: await makeEntry(user.id),
        amountCents: 500n,
        description: "Entry",
      }),
    ).rejects.toThrow(/under review|hold/i);
  });

  it("allows holds again once unfrozen", async () => {
    const user = await makeUser({ depositCents: 10_000 });
    const staff = await makeUser({ role: "ADMIN" });

    await setWalletFrozen({ userId: user.id, frozen: true, reason: "Review", actorId: staff.id });
    await setWalletFrozen({ userId: user.id, frozen: false, reason: null, actorId: staff.id });

    await expect(
      holdEntryFee({
        userId: user.id,
        entryId: await makeEntry(user.id),
        amountCents: 500n,
        description: "Entry",
      }),
    ).resolves.toBeTruthy();
  });

  it("requires a reason to freeze", async () => {
    const user = await makeUser();
    const staff = await makeUser({ role: "ADMIN" });
    await expect(
      setWalletFrozen({ userId: user.id, frozen: true, reason: null, actorId: staff.id }),
    ).rejects.toThrow(/reason/i);
  });
});

describe("transaction history", () => {
  it("shows the player's own movements, signed from their point of view", async () => {
    const user = await makeUser({ depositCents: 5000 });
    const entryId = await makeEntry(user.id, { entryFeeCents: 1000 });
    await holdEntryFee({ userId: user.id, entryId, amountCents: 1000n, description: "Entry" });

    const history = await getTransactionHistory(user.id, { limit: 10 });
    expect(history.items.length).toBeGreaterThanOrEqual(2);

    const dep = history.items.find((t) => t.type === "DEPOSIT")!;
    const hold = history.items.find((t) => t.type === "ENTRY_HOLD")!;
    expect(dep.signedCents).toBe(5000);
    // A hold leaves available, so the player sees it as money going out.
    expect(hold.signedCents).toBe(-1000);
  });

  it("returns an empty page for a user with no wallet", async () => {
    const history = await getTransactionHistory("nonexistent-user-id");
    expect(history.items).toHaveLength(0);
    expect(history.nextCursor).toBeNull();
  });
});
