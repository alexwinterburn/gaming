import type { NextRequest } from "next/server";
import { handler, noContent } from "@/lib/api";
import { requireActiveUser } from "@/lib/auth/session";
import { unlinkAccount } from "@/lib/games/linking";

export const DELETE = handler(
  async (_req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const user = await requireActiveUser();
    const { id } = await ctx.params;
    await unlinkAccount({ userId: user.id, gameAccountId: id });
    return noContent();
  },
);
