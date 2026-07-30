import type { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { handler, ok, parseQuery } from "@/lib/api";
import { challengeListSchema } from "@/lib/validation/schemas";
import { prisma } from "@/lib/db";
import { parseObjectives } from "@/lib/challenges/objectives";
import { getCurrentUser } from "@/lib/auth/session";

/** Public challenge browse. Cursor-paginated; no auth required. */
export const GET = handler(async (req: NextRequest) => {
  const query = parseQuery(req, challengeListSchema);
  const user = await getCurrentUser();

  const where: Prisma.ChallengeWhereInput = {
    deletedAt: null,
    status: query.status ?? "OPEN",
    ...(query.gameId ? { gameId: query.gameId } : {}),
    ...(query.format ? { format: query.format } : {}),
    ...(query.difficulty ? { difficulty: query.difficulty } : {}),
    ...(query.minEntryFee !== undefined || query.maxEntryFee !== undefined
      ? {
          entryFeeCents: {
            ...(query.minEntryFee !== undefined ? { gte: BigInt(query.minEntryFee) } : {}),
            ...(query.maxEntryFee !== undefined ? { lte: BigInt(query.maxEntryFee) } : {}),
          },
        }
      : {}),
    ...(query.search
      ? {
          OR: [
            { title: { contains: query.search, mode: "insensitive" } },
            { description: { contains: query.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const ORDER_BY: Record<string, Prisma.ChallengeOrderByWithRelationInput[]> = {
    prize: [{ prizeCents: "desc" }],
    entry: [{ entryFeeCents: "asc" }],
    expiring: [{ expiresAt: "asc" }],
    newest: [{ createdAt: "desc" }],
  };
  const orderBy = ORDER_BY[query.sort] ?? ORDER_BY.expiring;

  const rows = await prisma.challenge.findMany({
    where,
    include: {
      game: { select: { id: true, slug: true, name: true, accentHex: true } },
      ...(user ? { entries: { where: { userId: user.id }, select: { id: true, status: true } } } : {}),
    },
    orderBy: [{ isFeatured: "desc" }, ...orderBy],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });

  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;

  return ok({
    items: page.map((c) => ({
      id: c.id,
      slug: c.slug,
      title: c.title,
      description: c.description,
      format: c.format,
      status: c.status,
      entryFeeCents: Number(c.entryFeeCents),
      prizeCents: Number(c.prizeCents),
      rakeBps: c.rakeBps,
      difficulty: c.difficulty,
      maxEntrants: c.maxEntrants,
      entrantCount: c.entrantCount,
      expiresAt: c.expiresAt,
      isFeatured: c.isFeatured,
      objectives: parseObjectives(c.objectives),
      game: c.game,
      myEntry: "entries" in c ? ((c.entries as { id: string; status: string }[])[0] ?? null) : null,
    })),
    nextCursor: hasMore ? page[page.length - 1].id : null,
  });
});
