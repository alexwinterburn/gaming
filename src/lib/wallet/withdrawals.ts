import type { Prisma, WithdrawalStatus } from "@prisma/client";
import { prisma } from "../db";
import { badRequest, conflict, notFound } from "../errors";
import { applyBps, type Cents } from "../money";
import { audit } from "../audit";
import { notify } from "../notifications/service";
import { checkWithdrawalEligibility } from "../compliance/service";
import { getPaymentsProvider } from "../payments";
import { levelFor } from "../fraud/engine";
import { releaseWithdrawal, reserveWithdrawal, settleWithdrawal } from "./service";

/**
 * Withdrawal lifecycle.
 *
 *   REQUESTED ──> APPROVED ──> PROCESSING ──> PAID
 *        │            │                        └─> FAILED ─> (funds released)
 *        └─> COMPLIANCE_HOLD ─> APPROVED | REJECTED ─> (funds released)
 *
 * Funds are moved to the pending bucket the moment a request is made, so a
 * player cannot spend money they have already asked to withdraw. They only
 * leave the platform on PAID.
 */

export const MIN_WITHDRAWAL_CENTS = 1_000n; // $10
export const WITHDRAWAL_FEE_BPS = 0; // fee-free by policy; kept configurable

export type WithdrawalMethod = "bank_transfer" | "card" | "paypal";

export async function requestWithdrawal(params: {
  userId: string;
  amountCents: Cents;
  method: WithdrawalMethod;
  destinationToken: string;
  destinationLabel?: string;
  last4?: string;
}): Promise<{ id: string; status: WithdrawalStatus; checks: unknown[] }> {
  if (params.amountCents < MIN_WITHDRAWAL_CENTS) {
    throw badRequest(`The minimum withdrawal is $${Number(MIN_WITHDRAWAL_CENTS) / 100}.`);
  }

  const user = await prisma.user.findUnique({ where: { id: params.userId } });
  if (!user) throw notFound("User not found.");

  const gate = await checkWithdrawalEligibility({ user, amountCents: params.amountCents });

  const openRequest = await prisma.withdrawalRequest.findFirst({
    where: {
      userId: params.userId,
      status: { in: ["REQUESTED", "COMPLIANCE_HOLD", "APPROVED", "PROCESSING"] },
    },
  });
  if (openRequest) {
    throw conflict("You already have a withdrawal in progress. It must complete before you request another.");
  }

  const risk = await prisma.riskProfile.findUnique({ where: { userId: params.userId } });
  const riskLevel = risk ? levelFor(risk.score) : "LOW";

  // Blocking compliance failures don't reject the request outright — they route
  // it to a human. A player who needs to finish KYC should see their request
  // waiting on them, not silently disappear.
  const status: WithdrawalStatus =
    !gate.allowed || riskLevel === "HIGH" || riskLevel === "CRITICAL"
      ? "COMPLIANCE_HOLD"
      : "REQUESTED";

  const fee = applyBps(params.amountCents, WITHDRAWAL_FEE_BPS);

  const withdrawal = await prisma.$transaction(
    async (tx) => {
      const created = await tx.withdrawalRequest.create({
        data: {
          userId: params.userId,
          amountCents: params.amountCents,
          feeCents: fee,
          netCents: params.amountCents - fee,
          status,
          method: params.method,
          destination: {
            token: params.destinationToken,
            label: params.destinationLabel ?? null,
            last4: params.last4 ?? null,
          },
          complianceChecks: gate.checks as unknown as Prisma.InputJsonValue,
          riskLevel,
        },
      });

      // Reserve regardless of hold status — the money must stop being spendable.
      await reserveWithdrawal(
        { userId: params.userId, withdrawalId: created.id, amountCents: params.amountCents },
        tx,
      );

      await audit(
        {
          actorId: params.userId,
          action: "withdrawal.request",
          entityType: "WithdrawalRequest",
          entityId: created.id,
          summary: `Requested withdrawal of ${Number(params.amountCents)} cents via ${params.method}`,
          after: { amountCents: Number(params.amountCents), status },
        },
        tx,
      );

      return created;
    },
    { isolationLevel: "Serializable", timeout: 20_000 },
  );

  if (status === "COMPLIANCE_HOLD") {
    const blocker = gate.blockers[0];
    await notify({
      userId: params.userId,
      type: blocker?.code.startsWith("kyc") ? "KYC_REQUIRED" : "VERIFICATION_NEEDED",
      title: "Withdrawal needs a review",
      body:
        blocker?.detail ??
        "Your withdrawal is with our compliance team. We'll be in touch shortly.",
      href: "/app/withdraw",
    });
  }

  return { id: withdrawal.id, status, checks: gate.checks };
}

/** Staff approval. Kicks off the payout with the payments provider. */
export async function approveWithdrawal(params: {
  withdrawalId: string;
  actorId: string;
  note?: string;
}): Promise<void> {
  const withdrawal = await prisma.withdrawalRequest.findUnique({
    where: { id: params.withdrawalId },
  });
  if (!withdrawal) throw notFound("Withdrawal request not found.");
  if (!["REQUESTED", "COMPLIANCE_HOLD"].includes(withdrawal.status)) {
    throw conflict(`A withdrawal in status ${withdrawal.status} cannot be approved.`);
  }

  await prisma.$transaction(async (tx) => {
    await tx.withdrawalRequest.update({
      where: { id: params.withdrawalId },
      data: {
        status: "APPROVED",
        reviewedById: params.actorId,
        reviewedAt: new Date(),
        reviewNote: params.note ?? null,
      },
    });
    await audit(
      {
        actorId: params.actorId,
        action: "withdrawal.approve",
        entityType: "WithdrawalRequest",
        entityId: params.withdrawalId,
        summary: `Approved withdrawal of ${Number(withdrawal.amountCents)} cents`,
        before: { status: withdrawal.status },
        after: { status: "APPROVED" },
        reason: params.note ?? null,
      },
      tx,
    );
  });

  await notify({
    userId: withdrawal.userId,
    type: "WITHDRAWAL_APPROVED",
    title: "Withdrawal approved",
    body: `Your withdrawal of $${(Number(withdrawal.netCents) / 100).toFixed(2)} is on its way.`,
    href: "/app/wallet",
  });

  await processPayout(params.withdrawalId);
}

export async function rejectWithdrawal(params: {
  withdrawalId: string;
  actorId: string;
  reason: string;
}): Promise<void> {
  if (params.reason.trim().length < 8) {
    throw badRequest("Provide a reason the player can act on (min 8 characters).");
  }

  const withdrawal = await prisma.withdrawalRequest.findUnique({
    where: { id: params.withdrawalId },
  });
  if (!withdrawal) throw notFound("Withdrawal request not found.");
  if (["PAID", "REJECTED", "CANCELLED"].includes(withdrawal.status)) {
    throw conflict("This withdrawal is already closed.");
  }

  await prisma.$transaction(async (tx) => {
    await tx.withdrawalRequest.update({
      where: { id: params.withdrawalId },
      data: {
        status: "REJECTED",
        reviewedById: params.actorId,
        reviewedAt: new Date(),
        reviewNote: params.reason,
      },
    });
    await releaseWithdrawal(
      {
        userId: withdrawal.userId,
        withdrawalId: withdrawal.id,
        amountCents: withdrawal.amountCents,
        reason: params.reason,
      },
      tx,
    );
    await audit(
      {
        actorId: params.actorId,
        action: "withdrawal.reject",
        entityType: "WithdrawalRequest",
        entityId: params.withdrawalId,
        summary: `Rejected withdrawal of ${Number(withdrawal.amountCents)} cents`,
        before: { status: withdrawal.status },
        after: { status: "REJECTED" },
        reason: params.reason,
      },
      tx,
    );
  });

  await notify({
    userId: withdrawal.userId,
    type: "WITHDRAWAL_REJECTED",
    title: "Withdrawal not approved",
    body: `${params.reason} Your balance has been returned in full.`,
    href: "/support",
  });
}

/** Player-initiated cancellation, allowed while nothing has left the platform. */
export async function cancelWithdrawal(params: {
  withdrawalId: string;
  userId: string;
}): Promise<void> {
  const withdrawal = await prisma.withdrawalRequest.findUnique({
    where: { id: params.withdrawalId },
  });
  if (!withdrawal || withdrawal.userId !== params.userId) throw notFound("Withdrawal not found.");
  if (!["REQUESTED", "COMPLIANCE_HOLD"].includes(withdrawal.status)) {
    throw conflict("This withdrawal can no longer be cancelled.");
  }

  await prisma.$transaction(async (tx) => {
    await tx.withdrawalRequest.update({
      where: { id: params.withdrawalId },
      data: { status: "CANCELLED" },
    });
    await releaseWithdrawal(
      {
        userId: params.userId,
        withdrawalId: withdrawal.id,
        amountCents: withdrawal.amountCents,
        reason: "Cancelled by player",
      },
      tx,
    );
    await audit(
      {
        actorId: params.userId,
        action: "withdrawal.cancel",
        entityType: "WithdrawalRequest",
        entityId: params.withdrawalId,
        summary: "Player cancelled their withdrawal",
      },
      tx,
    );
  });
}

/** Sends the approved payout to the provider and reconciles the result. */
export async function processPayout(withdrawalId: string): Promise<void> {
  const withdrawal = await prisma.withdrawalRequest.findUnique({ where: { id: withdrawalId } });
  if (!withdrawal || withdrawal.status !== "APPROVED") return;

  await prisma.withdrawalRequest.update({
    where: { id: withdrawalId },
    data: { status: "PROCESSING" },
  });

  const provider = getPaymentsProvider();
  const destination = withdrawal.destination as { token: string; label?: string; last4?: string };

  try {
    const payout = await provider.createPayout({
      userId: withdrawal.userId,
      amountCents: withdrawal.netCents,
      currency: withdrawal.currency,
      destination: {
        token: destination.token,
        method: withdrawal.method as WithdrawalMethod,
        last4: destination.last4,
        label: destination.label,
      },
      idempotencyKey: `payout:${withdrawalId}`,
    });

    if (payout.status === "failed") {
      await failPayout(withdrawalId, payout.failureReason ?? "Provider rejected the payout");
      return;
    }

    await prisma.withdrawalRequest.update({
      where: { id: withdrawalId },
      data: { providerRef: payout.id, status: payout.status === "paid" ? "PROCESSING" : "PROCESSING" },
    });
  } catch (err) {
    await failPayout(withdrawalId, (err as Error).message);
  }
}

/** Polled by the worker: promotes PROCESSING payouts to PAID once settled. */
export async function reconcilePayouts(): Promise<{ paid: number; failed: number }> {
  const inFlight = await prisma.withdrawalRequest.findMany({
    where: { status: "PROCESSING", providerRef: { not: null } },
    take: 100,
  });

  const provider = getPaymentsProvider();
  let paid = 0;
  let failed = 0;

  for (const w of inFlight) {
    const payout = await provider.getPayout(w.providerRef!);
    if (!payout) continue;

    if (payout.status === "paid") {
      await prisma.$transaction(async (tx) => {
        await settleWithdrawal(
          {
            userId: w.userId,
            withdrawalId: w.id,
            amountCents: w.amountCents,
            feeCents: w.feeCents,
            providerRef: w.providerRef!,
          },
          tx,
        );
        await tx.withdrawalRequest.update({
          where: { id: w.id },
          data: { status: "PAID", paidAt: new Date() },
        });
      }, { isolationLevel: "Serializable", timeout: 20_000 });
      paid += 1;
    } else if (payout.status === "failed") {
      await failPayout(w.id, payout.failureReason ?? "Payout failed at the provider");
      failed += 1;
    }
  }

  return { paid, failed };
}

async function failPayout(withdrawalId: string, reason: string): Promise<void> {
  const withdrawal = await prisma.withdrawalRequest.findUnique({ where: { id: withdrawalId } });
  if (!withdrawal) return;

  await prisma.$transaction(async (tx) => {
    await tx.withdrawalRequest.update({
      where: { id: withdrawalId },
      data: { status: "FAILED", failureReason: reason.slice(0, 400) },
    });
    await releaseWithdrawal(
      {
        userId: withdrawal.userId,
        withdrawalId,
        amountCents: withdrawal.amountCents,
        reason: "Payout failed",
      },
      tx,
    );
    await audit(
      {
        action: "withdrawal.fail",
        entityType: "WithdrawalRequest",
        entityId: withdrawalId,
        summary: "Payout failed; funds returned to available balance",
        reason,
      },
      tx,
    );
  });

  await notify({
    userId: withdrawal.userId,
    type: "WITHDRAWAL_REJECTED",
    title: "Withdrawal couldn't be completed",
    body: "Your payout didn't go through and the full amount is back in your wallet. Check your payout details and try again.",
    href: "/app/withdraw",
  });
}

export async function listWithdrawals(userId: string, limit = 20) {
  return prisma.withdrawalRequest.findMany({
    where: { userId },
    orderBy: { requestedAt: "desc" },
    take: limit,
  });
}
