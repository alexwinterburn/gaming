import type { Prisma } from "@prisma/client";
import { prisma, type Db } from "../db";
import { AppError, badRequest, insufficientFunds, notFound } from "../errors";
import { ZERO, applyBps, type Cents } from "../money";
import { audit } from "../audit";
import {
  ensureWallet,
  getSystemAccount,
  getWalletAccounts,
  postTransaction,
  type PostedTransaction,
} from "./ledger";

/**
 * Wallet operations.
 *
 * Each function below expresses one business event as a balanced set of ledger
 * postings. The mapping is deliberately explicit so an auditor can read this
 * file and know exactly where every cent goes.
 */

export type WalletSnapshot = {
  walletId: string;
  currency: string;
  availableCents: Cents;
  reservedCents: Cents;
  pendingCents: Cents;
  totalCents: Cents;
  /** What the player could actually withdraw right now. */
  withdrawableCents: Cents;
  frozen: boolean;
  frozenReason: string | null;
  lifetimeDepositsCents: Cents;
  lifetimeWithdrawalsCents: Cents;
  lifetimeWinningsCents: Cents;
};

export async function getWallet(userId: string, db: Db = prisma): Promise<WalletSnapshot> {
  let wallet = await db.wallet.findUnique({ where: { userId } });
  if (!wallet) {
    await ensureWallet(userId, db);
    wallet = await db.wallet.findUnique({ where: { userId } });
  }
  if (!wallet) throw notFound("Wallet could not be provisioned.");

  return {
    walletId: wallet.id,
    currency: wallet.currency,
    availableCents: wallet.availableCents,
    reservedCents: wallet.reservedCents,
    pendingCents: wallet.pendingCents,
    totalCents: wallet.availableCents + wallet.reservedCents + wallet.pendingCents,
    withdrawableCents: wallet.frozen ? ZERO : wallet.availableCents,
    frozen: wallet.frozen,
    frozenReason: wallet.frozenReason,
    lifetimeDepositsCents: wallet.lifetimeDepositsCents,
    lifetimeWithdrawalsCents: wallet.lifetimeWithdrawalsCents,
    lifetimeWinningsCents: wallet.lifetimeWinningsCents,
  };
}

function assertUsable(wallet: { frozen: boolean; frozenReason: string | null }) {
  if (wallet.frozen) {
    throw new AppError(
      "WALLET_FROZEN",
      wallet.frozenReason ?? "Your wallet is temporarily on hold while we review your account.",
    );
  }
}

/**
 * Credits a completed deposit.
 * Gateway account is debited (money came in from outside), user available credited.
 */
export async function creditDeposit(params: {
  userId: string;
  amountCents: Cents;
  externalRef: string;
  method?: string;
  actorId?: string | null;
}): Promise<PostedTransaction> {
  if (params.amountCents <= ZERO) throw badRequest("Deposit amount must be positive.");

  return prisma.$transaction(async (tx) => {
    await ensureWallet(params.userId, tx);
    const accounts = await getWalletAccounts(params.userId, tx);
    const gateway = await getSystemAccount("SYSTEM_PAYMENT_GATEWAY", tx);

    const posted = await postTransaction(
      {
        type: "DEPOSIT",
        description: `Deposit via ${params.method ?? "card"}`,
        idempotencyKey: `deposit:${params.externalRef}`,
        externalRef: params.externalRef,
        metadata: { method: params.method ?? "card" },
        createdBy: params.actorId ?? null,
        lines: [
          { accountId: gateway.id, amountCents: -params.amountCents, memo: "Funds received" },
          { accountId: accounts.available, amountCents: params.amountCents, memo: "Deposit" },
        ],
      },
      tx,
    );

    if (!posted.idempotent) {
      await tx.wallet.update({
        where: { id: accounts.walletId },
        data: { lifetimeDepositsCents: { increment: params.amountCents } },
      });
      await audit(
        {
          actorId: params.actorId ?? params.userId,
          action: "wallet.deposit",
          entityType: "Wallet",
          entityId: accounts.walletId,
          summary: `Deposited ${params.amountCents} cents`,
          after: { amountCents: Number(params.amountCents), externalRef: params.externalRef },
        },
        tx,
      );
    }
    return posted;
  }, { isolationLevel: "Serializable", timeout: 20_000 });
}

/**
 * Holds an entry fee: available -> reserved. The money is still the player's;
 * it is just no longer spendable while the challenge is live.
 */
export async function holdEntryFee(params: {
  userId: string;
  entryId: string;
  amountCents: Cents;
  description: string;
}, db?: Db): Promise<PostedTransaction> {
  if (params.amountCents < ZERO) throw badRequest("Entry fee cannot be negative.");
  const run = async (tx: Db) => {
    const wallet = await tx.wallet.findUnique({ where: { userId: params.userId } });
    if (!wallet) throw notFound("Wallet not found.");
    assertUsable(wallet);

    if (wallet.availableCents < params.amountCents) {
      throw insufficientFunds(
        "You don't have enough available balance to enter this challenge.",
      );
    }

    const accounts = await getWalletAccounts(params.userId, tx);
    return postTransaction(
      {
        type: "ENTRY_HOLD",
        description: params.description,
        idempotencyKey: `entry-hold:${params.entryId}`,
        entryId: params.entryId,
        lines: [
          { accountId: accounts.available, amountCents: -params.amountCents, memo: "Entry hold" },
          { accountId: accounts.reserved, amountCents: params.amountCents, memo: "Reserved for entry" },
        ],
      },
      tx,
    );
  };

  if (db) return run(db);
  return prisma.$transaction(run, { isolationLevel: "Serializable", timeout: 20_000 });
}

/**
 * Captures a held entry fee at settlement: reserved -> prize pool + platform fee.
 * This is the moment the entry fee stops being the player's money.
 */
export async function captureEntryFee(params: {
  userId: string;
  entryId: string;
  amountCents: Cents;
  rakeBps: number;
}, db?: Db): Promise<PostedTransaction | null> {
  if (params.amountCents === ZERO) return null;

  const run = async (tx: Db) => {
    const accounts = await getWalletAccounts(params.userId, tx);
    const prizePool = await getSystemAccount("SYSTEM_PRIZE_POOL", tx);
    const feeAccount = await getSystemAccount("SYSTEM_PLATFORM_FEE", tx);

    const fee = applyBps(params.amountCents, params.rakeBps);
    const toPool = params.amountCents - fee;

    const lines = [
      { accountId: accounts.reserved, amountCents: -params.amountCents, memo: "Entry captured" },
    ];
    if (toPool > ZERO) lines.push({ accountId: prizePool.id, amountCents: toPool, memo: "Prize pool" });
    if (fee > ZERO) lines.push({ accountId: feeAccount.id, amountCents: fee, memo: "Platform fee" });

    return postTransaction(
      {
        type: "ENTRY_CAPTURE",
        description: "Entry fee captured at settlement",
        idempotencyKey: `entry-capture:${params.entryId}`,
        entryId: params.entryId,
        metadata: { rakeBps: params.rakeBps, feeCents: Number(fee) },
        lines,
      },
      tx,
    );
  };

  if (db) return run(db);
  return prisma.$transaction(run, { isolationLevel: "Serializable", timeout: 20_000 });
}

/** Releases a hold back to the player: reserved -> available. */
export async function refundEntryFee(params: {
  userId: string;
  entryId: string;
  amountCents: Cents;
  reason: string;
}, db?: Db): Promise<PostedTransaction | null> {
  if (params.amountCents === ZERO) return null;

  const run = async (tx: Db) => {
    const accounts = await getWalletAccounts(params.userId, tx);
    return postTransaction(
      {
        type: "ENTRY_REFUND",
        description: `Entry refunded — ${params.reason}`,
        idempotencyKey: `entry-refund:${params.entryId}`,
        entryId: params.entryId,
        metadata: { reason: params.reason },
        lines: [
          { accountId: accounts.reserved, amountCents: -params.amountCents, memo: "Hold released" },
          { accountId: accounts.available, amountCents: params.amountCents, memo: "Refund" },
        ],
      },
      tx,
    );
  };

  if (db) return run(db);
  return prisma.$transaction(run, { isolationLevel: "Serializable", timeout: 20_000 });
}

/** Pays a prize from the pool into the player's available balance. */
export async function creditPrize(params: {
  userId: string;
  entryId: string;
  amountCents: Cents;
  description: string;
}, db?: Db): Promise<PostedTransaction | null> {
  if (params.amountCents <= ZERO) return null;

  const run = async (tx: Db) => {
    await ensureWallet(params.userId, tx);
    const accounts = await getWalletAccounts(params.userId, tx);
    const prizePool = await getSystemAccount("SYSTEM_PRIZE_POOL", tx);

    const posted = await postTransaction(
      {
        type: "PRIZE_PAYOUT",
        description: params.description,
        idempotencyKey: `prize:${params.entryId}`,
        entryId: params.entryId,
        // The prize pool is a platform liability account and is expected to run
        // negative between entry capture and the next settlement cycle.
        allowNegative: [prizePool.id],
        lines: [
          { accountId: prizePool.id, amountCents: -params.amountCents, memo: "Prize awarded" },
          { accountId: accounts.available, amountCents: params.amountCents, memo: "Prize won" },
        ],
      },
      tx,
    );

    if (!posted.idempotent) {
      await tx.wallet.update({
        where: { id: accounts.walletId },
        data: { lifetimeWinningsCents: { increment: params.amountCents } },
      });
    }
    return posted;
  };

  if (db) return run(db);
  return prisma.$transaction(run, { isolationLevel: "Serializable", timeout: 20_000 });
}

/** Moves funds into the pending bucket while a payout is in flight. */
export async function reserveWithdrawal(params: {
  userId: string;
  withdrawalId: string;
  amountCents: Cents;
}, db?: Db): Promise<PostedTransaction> {
  const run = async (tx: Db) => {
    const wallet = await tx.wallet.findUnique({ where: { userId: params.userId } });
    if (!wallet) throw notFound("Wallet not found.");
    assertUsable(wallet);
    if (wallet.availableCents < params.amountCents) {
      throw insufficientFunds("Withdrawal exceeds your available balance.");
    }

    const accounts = await getWalletAccounts(params.userId, tx);
    return postTransaction(
      {
        type: "WITHDRAWAL",
        description: "Withdrawal requested",
        idempotencyKey: `withdrawal-reserve:${params.withdrawalId}`,
        withdrawalId: params.withdrawalId,
        lines: [
          { accountId: accounts.available, amountCents: -params.amountCents, memo: "Withdrawal hold" },
          { accountId: accounts.pending, amountCents: params.amountCents, memo: "Pending payout" },
        ],
      },
      tx,
    );
  };

  if (db) return run(db);
  return prisma.$transaction(run, { isolationLevel: "Serializable", timeout: 20_000 });
}

/** Settles a paid-out withdrawal: pending -> payout clearing (leaves the platform). */
export async function settleWithdrawal(params: {
  userId: string;
  withdrawalId: string;
  amountCents: Cents;
  feeCents: Cents;
  providerRef: string;
}, db?: Db): Promise<PostedTransaction> {
  const run = async (tx: Db) => {
    const accounts = await getWalletAccounts(params.userId, tx);
    const clearing = await getSystemAccount("SYSTEM_PAYOUT_CLEARING", tx);
    const feeAccount = await getSystemAccount("SYSTEM_PLATFORM_FEE", tx);

    const net = params.amountCents - params.feeCents;
    const lines = [
      { accountId: accounts.pending, amountCents: -params.amountCents, memo: "Payout sent" },
      { accountId: clearing.id, amountCents: net, memo: "Funds released" },
    ];
    if (params.feeCents > ZERO) {
      lines.push({ accountId: feeAccount.id, amountCents: params.feeCents, memo: "Withdrawal fee" });
    }

    const posted = await postTransaction(
      {
        type: "WITHDRAWAL",
        description: "Withdrawal paid",
        idempotencyKey: `withdrawal-settle:${params.withdrawalId}`,
        withdrawalId: params.withdrawalId,
        externalRef: params.providerRef,
        lines,
      },
      tx,
    );

    if (!posted.idempotent) {
      await tx.wallet.update({
        where: { id: accounts.walletId },
        data: { lifetimeWithdrawalsCents: { increment: params.amountCents } },
      });
    }
    return posted;
  };

  if (db) return run(db);
  return prisma.$transaction(run, { isolationLevel: "Serializable", timeout: 20_000 });
}

/** Returns a rejected/failed withdrawal to spendable balance. */
export async function releaseWithdrawal(params: {
  userId: string;
  withdrawalId: string;
  amountCents: Cents;
  reason: string;
}, db?: Db): Promise<PostedTransaction> {
  const run = async (tx: Db) => {
    const accounts = await getWalletAccounts(params.userId, tx);
    return postTransaction(
      {
        type: "WITHDRAWAL",
        description: `Withdrawal returned — ${params.reason}`,
        idempotencyKey: `withdrawal-release:${params.withdrawalId}`,
        withdrawalId: params.withdrawalId,
        metadata: { reason: params.reason },
        lines: [
          { accountId: accounts.pending, amountCents: -params.amountCents, memo: "Hold released" },
          { accountId: accounts.available, amountCents: params.amountCents, memo: "Returned to balance" },
        ],
      },
      tx,
    );
  };

  if (db) return run(db);
  return prisma.$transaction(run, { isolationLevel: "Serializable", timeout: 20_000 });
}

/** Promotional or referral credit funded by the platform. */
export async function creditPromo(params: {
  userId: string;
  amountCents: Cents;
  reference: string;
  description: string;
}, db?: Db): Promise<PostedTransaction | null> {
  if (params.amountCents <= ZERO) return null;

  const run = async (tx: Db) => {
    await ensureWallet(params.userId, tx);
    const accounts = await getWalletAccounts(params.userId, tx);
    const promo = await getSystemAccount("SYSTEM_PROMOTION", tx);
    return postTransaction(
      {
        type: "PROMO_CREDIT",
        description: params.description,
        idempotencyKey: `promo:${params.reference}`,
        allowNegative: [promo.id],
        lines: [
          { accountId: promo.id, amountCents: -params.amountCents, memo: "Promotion funded" },
          { accountId: accounts.available, amountCents: params.amountCents, memo: params.description },
        ],
      },
      tx,
    );
  };

  if (db) return run(db);
  return prisma.$transaction(run, { isolationLevel: "Serializable", timeout: 20_000 });
}

/**
 * Manual staff adjustment. Always requires a reason and always audited —
 * this is the single most abuse-prone operation in the product.
 */
export async function adjustBalance(params: {
  userId: string;
  amountCents: Cents;
  reason: string;
  actorId: string;
  reference?: string;
}): Promise<PostedTransaction> {
  if (params.amountCents === ZERO) throw badRequest("Adjustment cannot be zero.");
  if (params.reason.trim().length < 8) {
    throw badRequest("Provide a substantive reason for the adjustment (min 8 characters).");
  }

  return prisma.$transaction(async (tx) => {
    await ensureWallet(params.userId, tx);
    const accounts = await getWalletAccounts(params.userId, tx);
    const promo = await getSystemAccount("SYSTEM_PROMOTION", tx);
    const ref = params.reference ?? `${params.userId}:${Date.now()}`;

    const posted = await postTransaction(
      {
        type: "ADJUSTMENT",
        description: `Manual adjustment — ${params.reason}`,
        idempotencyKey: `adjustment:${ref}`,
        createdBy: params.actorId,
        allowNegative: [promo.id],
        metadata: { reason: params.reason, actorId: params.actorId },
        lines: [
          { accountId: promo.id, amountCents: -params.amountCents, memo: "Adjustment source" },
          { accountId: accounts.available, amountCents: params.amountCents, memo: params.reason },
        ],
      },
      tx,
    );

    await audit(
      {
        actorId: params.actorId,
        action: "wallet.adjust",
        entityType: "Wallet",
        entityId: accounts.walletId,
        summary: `Manual adjustment of ${params.amountCents} cents`,
        after: { amountCents: Number(params.amountCents) },
        reason: params.reason,
      },
      tx,
    );

    return posted;
  }, { isolationLevel: "Serializable", timeout: 20_000 });
}

export async function setWalletFrozen(params: {
  userId: string;
  frozen: boolean;
  reason: string | null;
  actorId: string;
}): Promise<void> {
  const wallet = await prisma.wallet.findUnique({ where: { userId: params.userId } });
  if (!wallet) throw notFound("Wallet not found.");
  if (params.frozen && !params.reason) throw badRequest("A reason is required to freeze a wallet.");

  await prisma.$transaction(async (tx) => {
    await tx.wallet.update({
      where: { id: wallet.id },
      data: { frozen: params.frozen, frozenReason: params.frozen ? params.reason : null },
    });
    await audit(
      {
        actorId: params.actorId,
        action: params.frozen ? "wallet.freeze" : "wallet.unfreeze",
        entityType: "Wallet",
        entityId: wallet.id,
        summary: params.frozen ? "Wallet frozen" : "Wallet unfrozen",
        before: { frozen: wallet.frozen },
        after: { frozen: params.frozen },
        reason: params.reason,
      },
      tx,
    );
  });
}

export type LedgerHistoryItem = {
  id: string;
  type: string;
  description: string;
  amountCents: number;
  /** Signed from the player's point of view: negative means money left them. */
  signedCents: number;
  status: string;
  postedAt: Date;
  entryId: string | null;
};

/** Player-facing transaction history: only entries that touched their accounts. */
export async function getTransactionHistory(
  userId: string,
  opts: { limit?: number; cursor?: string; types?: string[] } = {},
): Promise<{ items: LedgerHistoryItem[]; nextCursor: string | null }> {
  const limit = Math.min(opts.limit ?? 25, 100);
  const wallet = await prisma.wallet.findUnique({
    where: { userId },
    include: { accounts: { select: { id: true, type: true } } },
  });
  if (!wallet) return { items: [], nextCursor: null };

  const availableId = wallet.accounts.find((a) => a.type === "USER_AVAILABLE")?.id;
  const accountIds = wallet.accounts.map((a) => a.id);

  const where: Prisma.LedgerTransactionWhereInput = {
    entries: { some: { accountId: { in: accountIds } } },
    ...(opts.types?.length ? { type: { in: opts.types as never } } : {}),
  };

  const rows = await prisma.ledgerTransaction.findMany({
    where,
    include: { entries: { where: { accountId: { in: accountIds } } } },
    orderBy: [{ postedAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
  });

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  return {
    items: page.map((t) => {
      // The player perceives a change when their *available* balance moves;
      // internal available<->reserved shuffles show as the available leg.
      const availableLeg = t.entries.find((e) => e.accountId === availableId);
      const signed = availableLeg
        ? availableLeg.amountCents
        : t.entries.reduce((a, e) => a + e.amountCents, ZERO);
      return {
        id: t.id,
        type: t.type,
        description: t.description,
        amountCents: Number(t.amountCents),
        signedCents: Number(signed),
        status: t.status,
        postedAt: t.postedAt,
        entryId: t.entryId,
      };
    }),
    nextCursor: hasMore ? page[page.length - 1].id : null,
  };
}
