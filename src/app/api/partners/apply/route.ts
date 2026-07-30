import type { NextRequest } from "next/server";
import { created, handler, limit, parseBody } from "@/lib/api";
import { partnerApplicationSchema } from "@/lib/validation/schemas";
import { requireActiveUser } from "@/lib/auth/session";
import { applyForPartner } from "@/lib/partners/service";

export const POST = handler(async (req: NextRequest) => {
  const user = await requireActiveUser();
  await limit(req, "partner-apply", 3, 86400, user.id);

  const input = await parseBody(req, partnerApplicationSchema);
  const result = await applyForPartner({ userId: user.id, ...input });
  return created(result);
});
