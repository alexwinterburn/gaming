import type { NextRequest } from "next/server";
import { handler, notFoundResponse, ok } from "@/lib/api";
import { requireActiveUser } from "@/lib/auth/session";
import { previewChallengeForUser } from "@/lib/challenges/service";

/**
 * "What would my target be, and what are my odds?"
 *
 * Runs the identical pricing path as entry, so nothing a player is shown here
 * can differ from what they get when they pay.
 */
export const GET = handler(
  async (_req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const user = await requireActiveUser();
    const { id } = await ctx.params;

    const preview = await previewChallengeForUser({ userId: user.id, challengeId: id });
    if (!preview) return notFoundResponse("Challenge not found.");

    return ok(preview);
  },
);
