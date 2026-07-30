import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { Alert, SectionHeading } from "@/components/ui";
import { LinkGames, type LinkableGame } from "@/components/app/link-games";

export const metadata: Metadata = { title: "Linked games" };
export const dynamic = "force-dynamic";

export default async function LinkGamesPage() {
  const user = await requireUser();

  const [games, accounts, ratings] = await Promise.all([
    prisma.game.findMany({ where: { isActive: true }, orderBy: { sortOrder: "asc" } }),
    prisma.gameAccount.findMany({ where: { userId: user.id, deletedAt: null } }),
    prisma.skillRating.findMany({ where: { userId: user.id } }),
  ]);

  const accountOf = new Map(accounts.map((a) => [a.gameId, a]));
  const ratingOf = new Map(ratings.map((r) => [r.gameId, r]));

  const data: LinkableGame[] = games.map((game) => {
    const account = accountOf.get(game.id);
    const rating = ratingOf.get(game.id);
    return {
      id: game.id,
      slug: game.slug,
      name: game.name,
      publisher: game.publisher,
      accentHex: game.accentHex,
      shortDesc: game.shortDesc,
      connector: game.connector,
      isBeta: game.isBeta,
      platforms: game.platforms.length > 0 ? game.platforms : ["pc"],
      linked: account
        ? {
            id: account.id,
            handle: account.handle,
            status: account.status,
            platform: account.platform,
            region: account.region,
            lastSyncedAt: account.lastSyncedAt?.toISOString() ?? null,
            matchesRated: rating?.matchesRated ?? 0,
            rating: rating ? Math.round(rating.rating) : null,
          }
        : null,
    };
  });

  const linkedCount = data.filter((g) => g.linked?.status === "LINKED").length;

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        eyebrow={`${linkedCount} of ${data.length} linked`}
        title="Linked games"
        description="Each linked title gets its own Skill Rating and its own benchmarks. Link more titles to see more challenges."
      />

      {linkedCount === 0 && (
        <Alert tone="volt" title="Start here">
          You need at least one linked game before you can enter a challenge — that&apos;s what lets
          us verify your results and set a target you can actually hit.
        </Alert>
      )}

      <LinkGames games={data} />

      <Alert tone="neutral" title="What we can and can't do with your account">
        <ul className="mt-2 space-y-1 text-sm">
          <li>· Read your match history and per-match statistics.</li>
          <li>· We cannot play, purchase, message, or change any setting.</li>
          <li>· Access tokens are encrypted at rest and revoked the moment you unlink.</li>
          <li>· A game account can only be linked to one Podium account.</li>
        </ul>
      </Alert>
    </div>
  );
}
