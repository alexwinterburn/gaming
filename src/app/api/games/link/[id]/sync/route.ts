import type { NextRequest } from "next/server";
import { handler, limit, ok } from "@/lib/api";
import { requireActiveUser } from "@/lib/auth/session";
import { syncMatches } from "@/lib/games/linking";

export const POST = handler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const user = await requireActiveUser();
    // Syncs hit a third-party API, so this limit protects the publisher's
    // rate budget as much as ours.
    await limit(req, "match-sync", 12, 600, user.id);

    const { id } = await ctx.params;
    const result = await syncMatches({ userId: user.id, gameAccountId: id });
    return ok(result);
  },
);
