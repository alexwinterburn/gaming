import type { NextRequest } from "next/server";
import { handler, ok, parseBody } from "@/lib/api";
import { adminWithdrawalDecisionSchema } from "@/lib/validation/schemas";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { badRequest } from "@/lib/errors";
import { approveWithdrawal, rejectWithdrawal } from "@/lib/wallet/withdrawals";

export const GET = handler(async () => {
  await requirePermission("payout.review");
  const items = await prisma.withdrawalRequest.findMany({
    where: { status: { in: ["REQUESTED", "COMPLIANCE_HOLD", "APPROVED", "PROCESSING"] } },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          kycStatus: true,
          countryCode: true,
          createdAt: true,
          profile: { select: { displayName: true } },
          riskProfile: { select: { score: true, level: true } },
        },
      },
    },
    orderBy: [{ status: "asc" }, { requestedAt: "asc" }],
    take: 100,
  });
  return ok({ items });
});

export const POST = handler(async (req: NextRequest) => {
  const actor = await requirePermission("payout.approve");
  const input = await parseBody(req, adminWithdrawalDecisionSchema);

  if (input.approved) {
    await approveWithdrawal({
      withdrawalId: input.withdrawalId,
      actorId: actor.id,
      note: input.note,
    });
  } else {
    if (!input.reason || input.reason.trim().length < 8) {
      throw badRequest("A rejection needs a reason the player can act on.");
    }
    await rejectWithdrawal({
      withdrawalId: input.withdrawalId,
      actorId: actor.id,
      reason: input.reason,
    });
  }

  return ok({ withdrawalId: input.withdrawalId, approved: input.approved });
});
