import type { NextRequest } from "next/server";
import { handler, ok, parseBody } from "@/lib/api";
import { adminKycSchema } from "@/lib/validation/schemas";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { notify } from "@/lib/notifications/service";

export const GET = handler(async () => {
  await requirePermission("kyc.review");
  const items = await prisma.user.findMany({
    where: { kycStatus: { in: ["PENDING", "IN_REVIEW"] } },
    select: {
      id: true,
      email: true,
      kycStatus: true,
      countryCode: true,
      regionCode: true,
      createdAt: true,
      profile: { select: { displayName: true } },
      wallet: { select: { lifetimeWithdrawalsCents: true } },
    },
    orderBy: { createdAt: "asc" },
    take: 100,
  });
  return ok({ items });
});

export const POST = handler(async (req: NextRequest) => {
  const actor = await requirePermission("kyc.review");
  const input = await parseBody(req, adminKycSchema);

  const before = await prisma.user.findUniqueOrThrow({
    where: { id: input.userId },
    select: { kycStatus: true },
  });

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: input.userId },
      data: { kycStatus: input.decision },
    });
    await audit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: "kyc.review",
        entityType: "User",
        entityId: input.userId,
        summary: `KYC ${before.kycStatus} → ${input.decision}`,
        before: { kycStatus: before.kycStatus },
        after: { kycStatus: input.decision },
        reason: input.note,
      },
      tx,
    );
  });

  await notify({
    userId: input.userId,
    type: "KYC_REQUIRED",
    title:
      input.decision === "APPROVED"
        ? "Identity verified"
        : input.decision === "REJECTED"
          ? "Identity verification declined"
          : "Identity verification in review",
    body:
      input.decision === "APPROVED"
        ? "You're fully verified. Withdrawal thresholds no longer apply to your account."
        : input.note,
    href: "/app/profile",
  });

  return ok({ userId: input.userId, kycStatus: input.decision });
});
