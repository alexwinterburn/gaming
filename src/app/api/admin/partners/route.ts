import type { NextRequest } from "next/server";
import { z } from "zod";
import { handler, ok, parseBody } from "@/lib/api";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { decidePartnerApplication } from "@/lib/partners/service";

const schema = z.object({
  partnerId: z.string().cuid(),
  approved: z.boolean(),
  note: z.string().trim().max(1000).optional(),
  revShareBps: z.number().int().min(0).max(5000).optional(),
});

export const GET = handler(async () => {
  await requirePermission("partner.review");
  const items = await prisma.partner.findMany({
    where: { status: { in: ["APPLIED", "IN_REVIEW"] } },
    include: { user: { select: { email: true } } },
    orderBy: { createdAt: "asc" },
  });
  return ok({ items });
});

export const POST = handler(async (req: NextRequest) => {
  const actor = await requirePermission("partner.review");
  const input = await parseBody(req, schema);
  await decidePartnerApplication({ ...input, actorId: actor.id });
  return ok({ partnerId: input.partnerId, approved: input.approved });
});
