import type { NextRequest } from "next/server";
import { handler, limit, ok, parseBody } from "@/lib/api";
import { linkStartSchema } from "@/lib/validation/schemas";
import { requireActiveUser } from "@/lib/auth/session";
import { startLink } from "@/lib/games/linking";

export const POST = handler(async (req: NextRequest) => {
  const user = await requireActiveUser();
  await limit(req, "link-start", 20, 600, user.id);

  const input = await parseBody(req, linkStartSchema);
  const result = await startLink({ userId: user.id, ...input });

  return ok({
    game: { id: result.game.id, name: result.game.name },
    linkMethod: result.linkMethod,
    result: result.result,
  });
});
