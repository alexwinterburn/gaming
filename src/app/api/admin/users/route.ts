import type { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { handler, ok, parseBody, parseQuery } from "@/lib/api";
import { searchSchema, adminUserStatusSchema } from "@/lib/validation/schemas";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { notify } from "@/lib/notifications/service";
import { revokeAllSessions } from "@/lib/auth/session";

export const GET = handler(async (req: NextRequest) => {
  await requirePermission("user.read");
  const query = parseQuery(req, searchSchema);

  const where: Prisma.UserWhereInput = {
    ...(query.q
      ? {
          OR: [
            { email: { contains: query.q, mode: "insensitive" } },
            { profile: { displayName: { contains: query.q, mode: "insensitive" } } },
            { id: query.q },
          ],
        }
      : {}),
    ...(query.status ? { status: query.status as never } : {}),
    ...(query.role ? { role: query.role as never } : {}),
  };

  const rows = await prisma.user.findMany({
    where,
    include: {
      profile: { select: { displayName: true, avatarUrl: true } },
      wallet: { select: { availableCents: true, frozen: true } },
      riskProfile: { select: { score: true, level: true } },
      _count: { select: { entries: true, fraudFlags: true } },
    },
    orderBy: { createdAt: "desc" },
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });

  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;

  return ok({ items: page, nextCursor: hasMore ? page[page.length - 1].id : null });
});

/**
 * Account status change. Suspension revokes every session immediately —
 * a suspended user must not keep browsing on a valid cookie.
 */
export const PATCH = handler(async (req: NextRequest) => {
  const actor = await requirePermission("user.update_status");
  const input = await parseBody(req, adminUserStatusSchema);

  const target = await prisma.user.findUniqueOrThrow({ where: { id: input.userId } });

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: input.userId },
      data: { status: input.status, statusReason: input.reason },
    });
    await audit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: "user.status_change",
        entityType: "User",
        entityId: input.userId,
        summary: `Status ${target.status} → ${input.status}`,
        before: { status: target.status },
        after: { status: input.status },
        reason: input.reason,
      },
      tx,
    );
  });

  if (input.status === "SUSPENDED" || input.status === "CLOSED") {
    await revokeAllSessions(input.userId);
  }
  if (input.status === "RESTRICTED" || input.status === "SUSPENDED") {
    await notify({
      userId: input.userId,
      type: "ACCOUNT_RESTRICTED",
      title: "Your account status has changed",
      body: `Your account is now ${input.status.toLowerCase()}. ${input.reason}`,
      href: "/support",
    });
  }

  return ok({ userId: input.userId, status: input.status });
});
