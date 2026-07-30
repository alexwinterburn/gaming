import type { NextRequest } from "next/server";
import { handler, limit, ok, parseBody } from "@/lib/api";
import { depositSchema } from "@/lib/validation/schemas";
import { requireActiveUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { complianceBlocked, badRequest } from "@/lib/errors";
import { getPaymentsProvider } from "@/lib/payments";
import { creditDeposit } from "@/lib/wallet/service";
import { convertReferral } from "@/lib/partners/service";
import { checkAccountEligibility } from "@/lib/compliance/service";
import { ZERO } from "@/lib/money";

/**
 * Wallet top-up.
 *
 * With the mock provider the intent is created and confirmed inline so the
 * sandbox flow is one call. With a live PSP this returns the client secret and
 * the wallet is credited by the payment webhook instead — `creditDeposit` is
 * idempotent on the provider reference either way, so a webhook arriving after
 * an inline confirm cannot double-credit.
 */
export const POST = handler(async (req: NextRequest) => {
  const user = await requireActiveUser();
  await limit(req, "deposit", 15, 3600, user.id);

  const { amountCents } = await parseBody(req, depositSchema);

  const dbUser = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  const gate = await checkAccountEligibility(dbUser);
  if (!gate.allowed) {
    throw complianceBlocked(gate.blockers[0]?.detail ?? "You can't add funds right now.", {
      blockers: gate.blockers,
    });
  }

  const wallet = await prisma.wallet.findUnique({ where: { userId: user.id } });
  if (wallet?.frozen) {
    throw complianceBlocked(wallet.frozenReason ?? "Your wallet is on hold.");
  }

  // Self-imposed daily deposit limit.
  const profile = await prisma.userProfile.findUnique({ where: { userId: user.id } });
  if (profile?.depositLimitDaily) {
    const since = new Date();
    since.setHours(0, 0, 0, 0);
    const today = await prisma.ledgerTransaction.aggregate({
      where: {
        type: "DEPOSIT",
        postedAt: { gte: since },
        entries: { some: { account: { wallet: { userId: user.id } } } },
      },
      _sum: { amountCents: true },
    });
    const spent = today._sum.amountCents ?? ZERO;
    if (spent + BigInt(amountCents) > profile.depositLimitDaily) {
      throw badRequest(
        "That would exceed the daily deposit limit you set. You can lower a limit any time; increases take 24 hours.",
      );
    }
  }

  const provider = getPaymentsProvider();
  const idempotencyKey = `deposit:${user.id}:${Date.now()}`;

  const intent = await provider.createDepositIntent({
    userId: user.id,
    amountCents: BigInt(amountCents),
    currency: "USD",
    idempotencyKey,
    metadata: { userId: user.id },
  });

  if (!provider.confirmDepositIntent) {
    // Live provider: the client completes payment, the webhook credits us.
    return ok({
      status: intent.status,
      intentId: intent.id,
      clientSecret: intent.clientSecret,
      amountCents,
    });
  }

  const confirmed = await provider.confirmDepositIntent(intent.id);
  if (confirmed.status !== "succeeded") {
    return ok({ status: confirmed.status, intentId: confirmed.id, amountCents });
  }

  await creditDeposit({
    userId: user.id,
    amountCents: BigInt(amountCents),
    externalRef: confirmed.id,
    method: "card",
  });
  await convertReferral(user.id).catch(() => undefined);

  return ok({ status: "succeeded", intentId: confirmed.id, amountCents });
});
