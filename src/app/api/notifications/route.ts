import type { NextRequest } from "next/server";
import { handler, ok, parseQuery } from "@/lib/api";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { listNotifications, unreadCount } from "@/lib/notifications/service";

const schema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional().default(30),
  cursor: z.string().optional(),
  unreadOnly: z.coerce.boolean().optional(),
});

export const GET = handler(async (req: NextRequest) => {
  const user = await requireUser();
  const query = parseQuery(req, schema);
  const [result, unread] = await Promise.all([
    listNotifications(user.id, query),
    unreadCount(user.id),
  ]);
  return ok({ ...result, unread });
});
