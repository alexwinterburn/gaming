import type { Metadata } from "next";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { Avatar, Badge, Card, EmptyState, SectionHeading, Table, Td, Th } from "@/components/ui";
import { formatMoney } from "@/lib/money";
import { cn, formatNumber } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Leaderboard",
  description: "Top-rated players by title, and the biggest verified payouts on Podium.",
};

export const dynamic = "force-dynamic";

export default async function LeaderboardPage({
  searchParams,
}: {
  searchParams: Promise<{ game?: string }>;
}) {
  const params = await searchParams;

  const games = await prisma.game.findMany({
    where: { isActive: true },
    orderBy: { sortOrder: "asc" },
  });
  const activeGame = params.game
    ? (games.find((g) => g.slug === params.game) ?? games[0])
    : games[0];

  const [ratings, topEarners] = await Promise.all([
    activeGame
      ? prisma.skillRating.findMany({
          where: { gameId: activeGame.id, matchesRated: { gte: 3 } },
          include: {
            user: { select: { id: true, countryCode: true, profile: { select: { displayName: true, avatarUrl: true } } } },
          },
          orderBy: [{ rating: "desc" }, { confidence: "desc" }],
          take: 25,
        })
      : Promise.resolve([]),
    prisma.challengeEntry.groupBy({
      by: ["userId"],
      where: { status: "WON" },
      _sum: { payoutCents: true },
      _count: true,
      orderBy: { _sum: { payoutCents: "desc" } },
      take: 10,
    }),
  ]);

  const earnerProfiles = await prisma.userProfile.findMany({
    where: { userId: { in: topEarners.map((e) => e.userId) } },
    select: { userId: true, displayName: true, avatarUrl: true },
  });
  const profileOf = new Map(earnerProfiles.map((p) => [p.userId, p]));

  return (
    <>
      <section className="border-b border-white/[0.06] py-12">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <SectionHeading
            eyebrow="Public standings"
            title="Leaderboard"
            description="Ratings shown are established ratings only — players with at least three verified matches on that title."
          />
          <div className="mt-6 flex gap-2 overflow-x-auto scrollbar-thin pb-1">
            {games.map((g) => (
              <Link
                key={g.id}
                href={`/leaderboard?game=${g.slug}`}
                className={cn(
                  "inline-flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors",
                  activeGame?.id === g.id
                    ? "border-volt-400/40 bg-volt-400/10 text-volt-300"
                    : "border-white/[0.08] bg-white/[0.02] text-white/60 hover:border-white/20 hover:text-white",
                )}
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: g.accentHex }} />
                {g.name}
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="py-12">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
            <Card>
              <div className="flex items-center justify-between border-b border-white/[0.06] p-5">
                <h2 className="text-base font-bold text-white">
                  {activeGame?.name ?? "Ratings"} — top rated
                </h2>
                <Badge tone="muted">{ratings.length} ranked</Badge>
              </div>

              {ratings.length === 0 ? (
                <EmptyState
                  title="No established ratings yet"
                  description="Ratings appear here once players have at least three verified matches on this title."
                />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th className="w-14">#</Th>
                      <Th>Player</Th>
                      <Th className="text-right">Rating</Th>
                      <Th className="hidden text-right sm:table-cell">Tier</Th>
                      <Th className="hidden text-right md:table-cell">Matches</Th>
                      <Th className="hidden text-right md:table-cell">Form</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {ratings.map((r, i) => (
                      <tr key={r.id} className="transition-colors hover:bg-white/[0.02]">
                        <Td className="tnum font-bold text-muted">
                          {i < 3 ? (
                            <span className={cn("text-base", ["text-prize-400", "text-white/70", "text-[#C88B5A]"][i])}>
                              {i + 1}
                            </span>
                          ) : (
                            i + 1
                          )}
                        </Td>
                        <Td>
                          <div className="flex items-center gap-3">
                            <Avatar
                              name={r.user.profile?.displayName ?? "Player"}
                              src={r.user.profile?.avatarUrl}
                              size="sm"
                            />
                            <span className="truncate font-medium text-white">
                              {r.user.profile?.displayName ?? "Player"}
                            </span>
                          </div>
                        </Td>
                        <Td className="tnum text-right font-bold text-white">
                          {Math.round(r.rating)}
                        </Td>
                        <Td className="hidden text-right sm:table-cell">
                          <Badge tone={r.tier === "ELITE" || r.tier === "DIAMOND" ? "volt" : "muted"}>
                            {r.tier}
                          </Badge>
                        </Td>
                        <Td className="tnum hidden text-right md:table-cell">{r.matchesRated}</Td>
                        <Td className="tnum hidden text-right md:table-cell">
                          <span
                            className={cn(
                              "font-semibold",
                              r.trend > 8 ? "text-volt-300" : r.trend < -8 ? "text-danger-400" : "text-muted",
                            )}
                          >
                            {r.trend > 8 ? "▲" : r.trend < -8 ? "▼" : "—"} {Math.abs(Math.round(r.trend))}
                          </span>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>

            <Card>
              <div className="border-b border-white/[0.06] p-5">
                <h2 className="text-base font-bold text-white">Top earners</h2>
                <p className="mt-1 text-xs text-muted">Lifetime verified prize money.</p>
              </div>

              {topEarners.length === 0 ? (
                <EmptyState title="No payouts yet" description="Winners will appear here." />
              ) : (
                <ul className="divide-y divide-white/[0.04]">
                  {topEarners.map((e, i) => {
                    const profile = profileOf.get(e.userId);
                    return (
                      <li key={e.userId} className="flex items-center gap-3 p-4">
                        <span className="tnum w-5 shrink-0 text-sm font-bold text-muted">{i + 1}</span>
                        <Avatar name={profile?.displayName ?? "Player"} src={profile?.avatarUrl} size="sm" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-white">
                            {profile?.displayName ?? "Player"}
                          </p>
                          <p className="text-xs text-muted">{formatNumber(e._count)} wins</p>
                        </div>
                        <span className="tnum shrink-0 text-sm font-bold text-volt-300">
                          {formatMoney(e._sum.payoutCents ?? 0n)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          </div>
        </div>
      </section>
    </>
  );
}
