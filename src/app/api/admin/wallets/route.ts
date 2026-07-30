import type { NextRequest } from "next/server";
import { handler, ok, parseBody } from "@/lib/api";
import { adminAdjustSchema } from "@/lib/validation/schemas";
import { requirePermission } from "@/lib/auth/session";
import { adjustBalance } from "@/lib/wallet/service";

/** Manual balance adjustment. Highest-trust operation in the product. */
export const POST = handler(async (req: NextRequest) => {
  const actor = await requirePermission("wallet.adjust");
  const input = await parseBody(req, adminAdjustSchema);

  const posted = await adjustBalance({
    userId: input.userId,
    amountCents: BigInt(input.amountCents),
    reason: input.reason,
    actorId: actor.id,
  });

  return ok({ transactionId: posted.id, amountCents: Number(posted.amountCents) });
});
