import type { NextRequest } from "next/server";
import { handler, ok, parseBody } from "@/lib/api";
import { adminFraudDecisionSchema } from "@/lib/validation/schemas";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { resolveFlag } from "@/lib/fraud/service";

export const GET = handler(async () => {
  await requirePermission("fraud.read");
  const items = await prisma.fraudFlag.findMany({
    where: { status: { in: ["OPEN", "INVESTIGATING"] } },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          status: true,
          profile: { select: { displayName: true } },
          riskProfile: { select: { score: true, level: true } },
        },
      },
    },
    orderBy: [{ severity: "desc" }, { createdAt: "asc" }],
    take: 100,
  });
  return ok({ items });
});

export const POST = handler(async (req: NextRequest) => {
  const actor = await requirePermission("fraud.resolve");
  const input = await parseBody(req, adminFraudDecisionSchema);
  await resolveFlag({ ...input, actorId: actor.id });
  return ok({ flagId: input.flagId, status: input.status });
});
