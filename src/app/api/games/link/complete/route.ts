import type { NextRequest } from "next/server";
import { handler, limit, ok, parseBody } from "@/lib/api";
import { linkCompleteSchema } from "@/lib/validation/schemas";
import { requireActiveUser } from "@/lib/auth/session";
import { completeLink } from "@/lib/games/linking";
import { advanceOnboarding } from "@/lib/auth/service";

export const POST = handler(async (req: NextRequest) => {
  const user = await requireActiveUser();
  await limit(req, "link-complete", 10, 600, user.id);

  const input = await parseBody(req, linkCompleteSchema);
  const result = await completeLink({ userId: user.id, ...input });
  await advanceOnboarding(user.id);

  return ok({
    account: {
      id: result.account.id,
      handle: result.account.handle,
      status: result.account.status,
    },
    synced: result.synced,
    rated: result.rated,
  });
});
