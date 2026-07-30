import type { NextRequest } from "next/server";
import { handler, ok, parseBody } from "@/lib/api";
import { adminVerificationDecisionSchema } from "@/lib/validation/schemas";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { applyDecision, getReviewQueue } from "@/lib/verification/service";
import { enqueue, QUEUE_NAMES } from "@/lib/queue";

export const GET = handler(async () => {
  await requirePermission("verification.review");
  const queue = await getReviewQueue({ limit: 100 });
  return ok({ items: queue });
});

export const POST = handler(async (req: NextRequest) => {
  const actor = await requirePermission("verification.review");
  const input = await parseBody(req, adminVerificationDecisionSchema);

  await applyDecision({
    caseId: input.caseId,
    approved: input.approved,
    note: input.note,
    actorId: actor.id,
  });

  // If this was the last outstanding case on the challenge, settle it now.
  const vcase = await prisma.verificationCase.findUnique({
    where: { id: input.caseId },
    select: { entry: { select: { challengeId: true } } },
  });
  if (vcase?.entry) {
    const outstanding = await prisma.verificationCase.count({
      where: {
        entry: { challengeId: vcase.entry.challengeId },
        status: { in: ["MANUAL_REVIEW", "AUTO_PENDING", "ESCALATED"] },
      },
    });
    if (outstanding === 0) {
      await enqueue(QUEUE_NAMES.settlement, { challengeId: vcase.entry.challengeId });
    }
  }

  return ok({ caseId: input.caseId, decision: input.approved ? "APPROVED" : "REJECTED" });
});
