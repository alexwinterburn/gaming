import type { NextRequest } from "next/server";
import { z } from "zod";
import { handler, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { markRead } from "@/lib/notifications/service";

const schema = z.object({ ids: z.array(z.string().cuid()).max(200).optional() });

export const POST = handler(async (req: NextRequest) => {
  const user = await requireUser();
  // An empty body means "mark everything read".
  const body = await req.json().catch(() => ({}));
  const { ids } = schema.parse(body ?? {});
  const count = await markRead(user.id, ids);
  return ok({ marked: count });
});
