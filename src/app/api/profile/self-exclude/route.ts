import type { NextRequest } from "next/server";
import { z } from "zod";
import { handler, ok, parseBody } from "@/lib/api";
import { requireActiveUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { conflict } from "@/lib/errors";
import { audit } from "@/lib/audit";
import { recordConsent } from "@/lib/compliance/service";

const schema = z.object({ days: z.number().int().min(1).max(3650) });

/**
 * Self-exclusion is deliberately one-way: once set it cannot be shortened by
 * the player or by support. Attempting to reduce an active exclusion is
 * rejected rather than silently ignored.
 */
export const POST = handler(async (req: NextRequest) => {
  const user = await requireActiveUser();
  const { days } = await parseBody(req, schema);

  const existing = await prisma.user.findUniqueOrThrow({
    where: { id: user.id },
    select: { selfExcludedUntil: true },
  });

  const until = new Date(Date.now() + days * 86_400_000);
  if (existing.selfExcludedUntil && existing.selfExcludedUntil > until) {
    throw conflict("An active self-exclusion cannot be shortened.");
  }

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { selfExcludedUntil: until },
    });
    // No promotional contact while an exclusion is running.
    await tx.userProfile.updateMany({
      where: { userId: user.id },
      data: { marketingOptIn: false },
    });
    await recordConsent({
      userId: user.id,
      kind: "responsible_play",
      version: `self_exclusion_${days}d`,
      db: tx,
    });
    await audit(
      {
        actorId: user.id,
        action: "profile.self_exclude",
        entityType: "User",
        entityId: user.id,
        summary: `Self-excluded for ${days} days`,
        before: { selfExcludedUntil: existing.selfExcludedUntil },
        after: { selfExcludedUntil: until },
      },
      tx,
    );
  });

  return ok({ selfExcludedUntil: until });
});
