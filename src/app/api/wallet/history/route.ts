import type { NextRequest } from "next/server";
import { z } from "zod";
import { handler, ok, parseQuery } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { getTransactionHistory, getWallet } from "@/lib/wallet/service";

const schema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
  cursor: z.string().optional(),
});

export const GET = handler(async (req: NextRequest) => {
  const user = await requireUser();
  const query = parseQuery(req, schema);
  const [wallet, history] = await Promise.all([
    getWallet(user.id),
    getTransactionHistory(user.id, query),
  ]);
  return ok({ wallet, ...history });
});
