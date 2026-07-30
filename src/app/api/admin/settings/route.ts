import type { NextRequest } from "next/server";
import { handler, ok, parseBody } from "@/lib/api";
import { jurisdictionRuleSchema } from "@/lib/validation/schemas";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";

export const GET = handler(async () => {
  await requirePermission("settings.manage");
  const [rules, settings] = await Promise.all([
    prisma.jurisdictionRule.findMany({ orderBy: [{ countryCode: "asc" }, { regionCode: "asc" }] }),
    prisma.platformSetting.findMany(),
  ]);
  return ok({ rules, settings });
});

/**
 * Upserts a jurisdiction rule. This is the seam that lets counsel change market
 * posture — open/close a market, raise a minimum age, disable paid entry —
 * without a code deploy. Every change is audited.
 */
export const PUT = handler(async (req: NextRequest) => {
  const actor = await requirePermission("settings.manage");
  const input = await parseBody(req, jurisdictionRuleSchema);
  const regionCode = input.regionCode || null;

  const existing = await prisma.jurisdictionRule.findFirst({
    where: { countryCode: input.countryCode, regionCode },
  });

  const data = {
    countryCode: input.countryCode,
    regionCode,
    allowed: input.allowed,
    minAge: input.minAge,
    paidPlayAllowed: input.paidPlayAllowed,
    kycRequiredForPlay: input.kycRequiredForPlay,
    kycThresholdCents: BigInt(input.kycThresholdCents),
    maxDailyEntryCents: BigInt(input.maxDailyEntryCents),
    note: input.note ?? null,
  };

  const rule = existing
    ? await prisma.jurisdictionRule.update({ where: { id: existing.id }, data })
    : await prisma.jurisdictionRule.create({ data });

  await audit({
    actorId: actor.id,
    actorRole: actor.role,
    action: "settings.jurisdiction_update",
    entityType: "JurisdictionRule",
    entityId: rule.id,
    summary: `Rule updated for ${input.countryCode}${regionCode ? `-${regionCode}` : ""}`,
    before: existing ?? undefined,
    after: data,
  });

  return ok({ rule });
});
