import type { NextRequest } from "next/server";
import { created, handler, ok, parseBody } from "@/lib/api";
import { promoSchema } from "@/lib/validation/schemas";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";

export const GET = handler(async () => {
  await requirePermission("promo.manage");
  const items = await prisma.promoCampaign.findMany({
    where: { deletedAt: null },
    orderBy: { createdAt: "desc" },
  });
  return ok({ items });
});

export const POST = handler(async (req: NextRequest) => {
  const actor = await requirePermission("promo.manage");
  const input = await parseBody(req, promoSchema);

  const promo = await prisma.promoCampaign.upsert({
    where: { code: input.code },
    create: {
      code: input.code,
      name: input.name,
      type: input.type,
      description: input.description,
      status: input.status ?? "DRAFT",
      valueCents: BigInt(input.valueCents ?? 0),
      valueBps: input.valueBps ?? 0,
      maxRedemptions: input.maxRedemptions ?? 0,
      perUserLimit: input.perUserLimit ?? 1,
      startsAt: input.startsAt ? new Date(input.startsAt) : new Date(),
      endsAt: input.endsAt ? new Date(input.endsAt) : null,
    },
    update: {
      name: input.name,
      description: input.description,
      status: input.status ?? "DRAFT",
      valueCents: BigInt(input.valueCents ?? 0),
      valueBps: input.valueBps ?? 0,
      maxRedemptions: input.maxRedemptions ?? 0,
      perUserLimit: input.perUserLimit ?? 1,
      endsAt: input.endsAt ? new Date(input.endsAt) : null,
    },
  });

  await audit({
    actorId: actor.id,
    actorRole: actor.role,
    action: "promo.upsert",
    entityType: "PromoCampaign",
    entityId: promo.id,
    summary: `Promotion ${promo.code} saved as ${promo.status}`,
    after: { code: promo.code, status: promo.status, type: promo.type },
  });

  return created({ promo });
});
