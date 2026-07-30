import type { NextRequest } from "next/server";
import { handler, noContent } from "@/lib/api";
import { requireActiveUser } from "@/lib/auth/session";
import { cancelWithdrawal } from "@/lib/wallet/withdrawals";

export const POST = handler(
  async (_req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const user = await requireActiveUser();
    const { id } = await ctx.params;
    await cancelWithdrawal({ withdrawalId: id, userId: user.id });
    return noContent();
  },
);
