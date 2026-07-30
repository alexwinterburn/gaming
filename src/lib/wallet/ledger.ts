import type { LedgerAccountType, LedgerTxType, Prisma } from "@prisma/client";
import { prisma, type Db } from "../db";
import { AppError, conflict, insufficientFunds, notFound } from "../errors";
import { ZERO, type Cents } from "../money";

/**
 * Double-entry ledger core.
 *
 * Invariants enforced here, not by convention:
 *
 *  1. Every transaction's entries sum to exactly zero.
 *  2. A user's available balance can never go negative (system accounts can —
 *     that is what makes them the counterparty).
 *  3. Posting is idempotent on `idempotencyKey`: replaying the same intent
 *     returns the original transaction rather than double-moving money.
 *  4. Cached balances on LedgerAccount/Wallet are updated inside the same
 *     transaction as the entries, so a crash cannot desynchronise them.
 *
 * Sign convention: a positive entry amount increases that account's balance.
 * "Money left the user" is a negative entry on the user's account and an equal
 * positive entry on the counterparty.
 */

export type PostingLine = {
  accountId: string;
  amountCents: Cents;
  memo?: string;
};

export type PostTransactionInput = {
  type: LedgerTxType;
  description: string;
  idempotencyKey: string;
  lines: PostingLine[];
  currency?: string;
  entryId?: string | null;
  withdrawalId?: string | null;
  externalRef?: string | null;
  metadata?: Prisma.InputJsonValue;
  createdBy?: string | null;
  /** Skip the non-negative check — only ever true for system counterparties. */
  allowNegative?: string[];
};

export type PostedTransaction = {
  id: string;
  type: LedgerTxType;
  amountCents: Cents;
  idempotent: boolean;
};

const USER_ACCOUNT_TYPES: LedgerAccountType[] = [
  "USER_AVAILABLE",
  "USER_RESERVED",
  "USER_PENDING",
];

const SYSTEM_ACCOUNT_TYPES: LedgerAccountType[] = [
  "SYSTEM_PAYMENT_GATEWAY",
  "SYSTEM_PRIZE_POOL",
  "SYSTEM_PLATFORM_FEE",
  "SYSTEM_PROMOTION",
  "SYSTEM_PAYOUT_CLEARING",
];

/** Ensures the five singleton platform accounts exist. Safe to call repeatedly. */
export async function ensureSystemAccounts(db: Db = prisma, currency = "USD"): Promise<void> {
  for (const type of SYSTEM_ACCOUNT_TYPES) {
    const existing = await db.ledgerAccount.findFirst({
      where: { walletId: null, type, currency },
    });
    if (!existing) {
      await db.ledgerAccount.create({ data: { walletId: null, type, currency } });
    }
  }
}

export async function getSystemAccount(
  type: LedgerAccountType,
  db: Db = prisma,
  currency = "USD",
): Promise<{ id: string }> {
  const account = await db.ledgerAccount.findFirst({
    where: { walletId: null, type, currency },
    select: { id: true },
  });
  if (!account) throw notFound(`System ledger account ${type} is not provisioned.`);
  return account;
}

/** Creates a wallet with its three sub-accounts. Idempotent per user. */
export async function ensureWallet(
  userId: string,
  db: Db = prisma,
  currency = "USD",
): Promise<{ id: string }> {
  const existing = await db.wallet.findUnique({ where: { userId }, select: { id: true } });
  if (existing) return existing;

  const wallet = await db.wallet.create({ data: { userId, currency } });
  for (const type of USER_ACCOUNT_TYPES) {
    await db.ledgerAccount.create({ data: { walletId: wallet.id, type, currency } });
  }
  return { id: wallet.id };
}

export async function getWalletAccounts(
  userId: string,
  db: Db = prisma,
): Promise<Record<"available" | "reserved" | "pending", string> & { walletId: string }> {
  const wallet = await db.wallet.findUnique({
    where: { userId },
    include: { accounts: true },
  });
  if (!wallet) throw notFound("Wallet not found for this user.");

  const find = (t: LedgerAccountType) => {
    const acc = wallet.accounts.find((a) => a.type === t);
    if (!acc) throw notFound(`Ledger account ${t} missing for wallet ${wallet.id}`);
    return acc.id;
  };

  return {
    walletId: wallet.id,
    available: find("USER_AVAILABLE"),
    reserved: find("USER_RESERVED"),
    pending: find("USER_PENDING"),
  };
}

/**
 * Posts a balanced transaction.
 *
 * Must be called inside a database transaction when the caller has other work
 * to commit atomically with it; `postTransaction` will open its own if not.
 */
export async function postTransaction(
  input: PostTransactionInput,
  db?: Db,
): Promise<PostedTransaction> {
  if (db) return postInner(input, db);
  return prisma.$transaction((tx) => postInner(input, tx), {
    isolationLevel: "Serializable",
    timeout: 15_000,
  });
}

async function postInner(input: PostTransactionInput, db: Db): Promise<PostedTransaction> {
  const currency = input.currency ?? "USD";

  if (input.lines.length < 2) {
    throw new AppError("LEDGER_IMBALANCE", "A ledger transaction needs at least two entries.");
  }

  const sum = input.lines.reduce((acc, l) => acc + l.amountCents, ZERO);
  if (sum !== ZERO) {
    throw new AppError(
      "LEDGER_IMBALANCE",
      `Ledger entries do not balance (off by ${sum} cents).`,
      { idempotencyKey: input.idempotencyKey },
    );
  }
  if (input.lines.some((l) => l.amountCents === ZERO)) {
    throw new AppError("LEDGER_IMBALANCE", "Zero-value ledger entries are not allowed.");
  }

  // Idempotency: replaying an intent returns the original posting untouched.
  const prior = await db.ledgerTransaction.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
    select: { id: true, type: true, amountCents: true },
  });
  if (prior) {
    return { id: prior.id, type: prior.type, amountCents: prior.amountCents, idempotent: true };
  }

  const total = input.lines
    .filter((l) => l.amountCents > ZERO)
    .reduce((acc, l) => acc + l.amountCents, ZERO);

  const transaction = await db.ledgerTransaction.create({
    data: {
      type: input.type,
      status: "POSTED",
      currency,
      amountCents: total,
      description: input.description,
      idempotencyKey: input.idempotencyKey,
      entryId: input.entryId ?? null,
      withdrawalId: input.withdrawalId ?? null,
      externalRef: input.externalRef ?? null,
      metadata: input.metadata ?? {},
      createdBy: input.createdBy ?? null,
    },
  });

  const allowNegative = new Set(input.allowNegative ?? []);

  for (const line of input.lines) {
    await db.ledgerEntry.create({
      data: {
        transactionId: transaction.id,
        accountId: line.accountId,
        amountCents: line.amountCents,
        currency,
        memo: line.memo ?? null,
      },
    });

    const account = await db.ledgerAccount.update({
      where: { id: line.accountId },
      data: { balanceCents: { increment: line.amountCents } },
      select: { id: true, type: true, balanceCents: true, walletId: true },
    });

    const isUserAccount = account.walletId !== null;
    if (isUserAccount && account.balanceCents < ZERO && !allowNegative.has(account.id)) {
      // Throwing rolls back the enclosing transaction, so the balance never sticks.
      throw insufficientFunds(
        `This would overdraw the ${account.type.replace("USER_", "").toLowerCase()} balance.`,
      );
    }
  }

  await refreshWalletCaches(input.lines.map((l) => l.accountId), db);

  return {
    id: transaction.id,
    type: transaction.type,
    amountCents: total,
    idempotent: false,
  };
}

/** Mirrors ledger account balances onto the wallet row players actually read. */
async function refreshWalletCaches(accountIds: string[], db: Db): Promise<void> {
  const accounts = await db.ledgerAccount.findMany({
    where: { id: { in: accountIds }, walletId: { not: null } },
    select: { walletId: true },
  });
  const walletIds = [...new Set(accounts.map((a) => a.walletId!))];

  for (const walletId of walletIds) {
    const rows = await db.ledgerAccount.findMany({
      where: { walletId },
      select: { type: true, balanceCents: true },
    });
    const pick = (t: LedgerAccountType) =>
      rows.find((r) => r.type === t)?.balanceCents ?? ZERO;

    await db.wallet.update({
      where: { id: walletId },
      data: {
        availableCents: pick("USER_AVAILABLE"),
        reservedCents: pick("USER_RESERVED"),
        pendingCents: pick("USER_PENDING"),
      },
    });
  }
}

/**
 * Reverses a posted transaction by writing the mirror-image entries.
 * The original is preserved — a ledger is never edited, only appended to.
 */
export async function reverseTransaction(
  transactionId: string,
  reason: string,
  actorId?: string | null,
  db: Db = prisma,
): Promise<PostedTransaction> {
  const original = await db.ledgerTransaction.findUnique({
    where: { id: transactionId },
    include: { entries: true, reversedBy: true },
  });
  if (!original) throw notFound("Ledger transaction not found.");
  if (original.status === "REVERSED" || original.reversedBy) {
    throw conflict("That transaction has already been reversed.");
  }

  const posted = await postTransaction(
    {
      type: "REVERSAL",
      description: `Reversal: ${original.description} — ${reason}`,
      idempotencyKey: `reversal:${transactionId}`,
      currency: original.currency,
      entryId: original.entryId,
      withdrawalId: original.withdrawalId,
      metadata: { reversedTransactionId: transactionId, reason },
      createdBy: actorId ?? null,
      lines: original.entries.map((e) => ({
        accountId: e.accountId,
        amountCents: -e.amountCents,
        memo: `Reversal of ${e.id}`,
      })),
    },
    db,
  );

  await db.ledgerTransaction.update({
    where: { id: transactionId },
    data: { status: "REVERSED" },
  });
  await db.ledgerTransaction.update({
    where: { id: posted.id },
    data: { reversesId: transactionId },
  });

  return posted;
}

/**
 * Recomputes cached balances from raw entries and reports drift.
 * Run on a schedule; drift should always be zero.
 */
export async function reconcileAccount(accountId: string, db: Db = prisma) {
  const account = await db.ledgerAccount.findUnique({ where: { id: accountId } });
  if (!account) throw notFound("Ledger account not found.");

  const agg = await db.ledgerEntry.aggregate({
    where: { accountId },
    _sum: { amountCents: true },
  });
  const trueBalance = agg._sum.amountCents ?? ZERO;
  const drift = account.balanceCents - trueBalance;

  if (drift !== ZERO) {
    await db.ledgerAccount.update({
      where: { id: accountId },
      data: { balanceCents: trueBalance },
    });
  }

  return { accountId, cached: account.balanceCents, actual: trueBalance, drift };
}

/** Global integrity check: every transaction's entries must sum to zero. */
export async function findImbalancedTransactions(db: Db = prisma, limit = 100) {
  const rows = await db.$queryRaw<{ id: string; drift: bigint }[]>`
    SELECT t.id, SUM(e."amountCents")::bigint AS drift
    FROM ledger_transactions t
    JOIN ledger_entries e ON e."transactionId" = t.id
    GROUP BY t.id
    HAVING SUM(e."amountCents") <> 0
    LIMIT ${limit}
  `;
  return rows;
}
