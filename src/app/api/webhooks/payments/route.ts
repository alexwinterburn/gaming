import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { handler, ok } from "@/lib/api";
import { prisma } from "@/lib/db";
import { getPaymentsProvider } from "@/lib/payments";
import { creditDeposit } from "@/lib/wallet/service";
import { convertReferral } from "@/lib/partners/service";
import { reconcilePayouts } from "@/lib/wallet/withdrawals";

/**
 * Payment provider webhook.
 *
 * Signature verification is delegated to the provider adapter, so the same
 * route works for Stripe's `t=…,v1=…` scheme and the mock provider's plain
 * HMAC. Deposits are credited through the ledger's idempotency key on the
 * payment intent id, so redelivery is harmless.
 */
export const POST = handler(async (req: NextRequest) => {
  const raw = await req.text();
  const provider = getPaymentsProvider();

  const signature =
    req.headers.get("stripe-signature") ?? req.headers.get("x-podium-signature");

  const verification = await provider.verifyWebhook(raw, signature);
  if (!verification.ok) {
    return NextResponse.json(
      { error: { code: "FORBIDDEN", message: verification.reason } },
      { status: 403 },
    );
  }

  const existing = await prisma.webhookEvent.findUnique({
    where: { provider_externalId: { provider: provider.name, externalId: verification.eventId } },
  });
  if (existing?.processedAt) {
    return ok({ status: "duplicate" });
  }

  const event =
    existing ??
    (await prisma.webhookEvent.create({
      data: {
        provider: provider.name,
        externalId: verification.eventId,
        eventType: verification.type,
        signature,
        payload: JSON.parse(raw),
      },
    }));

  try {
    const result = await process(verification.type, verification.data);
    await prisma.webhookEvent.update({
      where: { id: event.id },
      data: { processedAt: new Date(), attempts: { increment: 1 } },
    });
    return ok({ status: "processed", ...result });
  } catch (err) {
    await prisma.webhookEvent.update({
      where: { id: event.id },
      data: { error: (err as Error).message.slice(0, 500), attempts: { increment: 1 } },
    });
    throw err;
  }
});

async function process(type: string, data: Record<string, unknown>) {
  switch (type) {
    case "payment_intent.succeeded": {
      const userId = (data.metadata as Record<string, string> | undefined)?.userId;
      const amount = Number(data.amount ?? 0);
      const id = String(data.id ?? "");
      if (!userId || !amount || !id) return { handled: false, reason: "incomplete_payload" };

      await creditDeposit({
        userId,
        amountCents: BigInt(amount),
        externalRef: id,
        method: "card",
      });
      await convertReferral(userId).catch(() => undefined);
      return { handled: true, event: "deposit_credited" };
    }

    case "payment_intent.payment_failed":
      // Nothing to reverse: we only ever credit on success.
      return { handled: true, event: "deposit_failed_noop" };

    case "transfer.paid":
    case "payout.paid":
    case "payout.failed": {
      const result = await reconcilePayouts();
      return { handled: true, event: "payouts_reconciled", ...result };
    }

    default:
      return { handled: false, reason: "unhandled_event_type" };
  }
}
