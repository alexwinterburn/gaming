import type { NextRequest } from "next/server";
import { created, handler, limit, ok, parseBody } from "@/lib/api";
import { withdrawalSchema } from "@/lib/validation/schemas";
import { requireActiveUser } from "@/lib/auth/session";
import { listWithdrawals, requestWithdrawal } from "@/lib/wallet/withdrawals";

export const GET = handler(async () => {
  const user = await requireActiveUser();
  const withdrawals = await listWithdrawals(user.id, 25);
  return ok({ items: withdrawals });
});

export const POST = handler(async (req: NextRequest) => {
  const user = await requireActiveUser();
  await limit(req, "withdraw", 8, 3600, user.id);

  const input = await parseBody(req, withdrawalSchema);
  const result = await requestWithdrawal({
    userId: user.id,
    amountCents: BigInt(input.amountCents),
    method: input.method,
    destinationToken: input.destinationToken,
    destinationLabel: input.destinationLabel,
    last4: input.last4,
  });

  return created(result);
});
