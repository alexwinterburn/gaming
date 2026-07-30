import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { Badge, ButtonLink, Card, EmptyState } from "@/components/ui";
import { statLabel } from "@/lib/challenges/objectives";
import { formatNumber } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Supported games",
  description:
    "The titles Podium supports today, how each one links, and which stats drive your Skill Rating.",
};

export const dynamic = "force-dynamic";

const LINK_METHOD_COPY: Record<string, string> = {
  riot: "Sign in with Riot",
  "riot-lol": "Sign in with Riot",
  epic: "Sign in with Epic",
  steam: "Sign in through Steam",
  activision: "Verify by Activision ID",
  battlenet: "Sign in with Battle.net",
  ea: "Verify with an in-game code",
};

export default async function GamesPage() {
  const games = await prisma.game.findMany({
    where: { isActive: true },
    include: {
      _count: { select: { gameAccounts: true, challenges: true } },
    },
    orderBy: { sortOrder: "asc" },
  });

  return (
    <>
      <section className="relative overflow-hidden border-b border-white/[0.06] py-16">
        <div className="pointer-events-none absolute inset-0 grid-bg opacity-30" aria-hidden />
        <div className="relative mx-auto max-w-3xl px-4 text-center sm:px-6">
          <Badge tone="volt" className="mx-auto">
            {games.length} titles live
          </Badge>
          <h1 className="mt-6 text-4xl font-extrabold tracking-tight text-white sm:text-5xl text-balance">
            Games we can verify
          </h1>
          <p className="mt-5 text-lg text-white/70 text-pretty">
            We only support titles where match results can be independently verified. If we
            can&apos;t prove what happened, we won&apos;t pay out on it — so we don&apos;t list it.
          </p>
        </div>
      </section>

      <section className="py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          {games.length === 0 ? (
            <EmptyState
              title="No games configured"
              description="Run the seed script to populate supported titles."
            />
          ) : (
            <div className="grid gap-5 lg:grid-cols-2">
              {games.map((game) => (
                <Card key={game.id} id={game.slug} className="relative overflow-hidden p-6 scroll-mt-24">
                  <div
                    className="pointer-events-none absolute -right-16 -top-16 h-44 w-44 rounded-full opacity-20 blur-3xl"
                    style={{ backgroundColor: game.accentHex }}
                    aria-hidden
                  />

                  <div className="relative flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-2xs font-semibold uppercase tracking-wider text-muted">
                        {game.publisher}
                      </p>
                      <h2 className="mt-1.5 text-2xl font-bold tracking-tight text-white">
                        {game.name}
                      </h2>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      {game.isBeta && <Badge tone="surge">Beta</Badge>}
                      <Badge tone="muted">{LINK_METHOD_COPY[game.connector] ?? "OAuth"}</Badge>
                    </div>
                  </div>

                  <p className="relative mt-3 text-sm leading-relaxed text-white/70 text-pretty">
                    {game.shortDesc}
                  </p>

                  <div className="relative mt-5">
                    <p className="label mb-2">Stats we rate</p>
                    <div className="flex flex-wrap gap-1.5">
                      {game.statKeys.map((key) => (
                        <span
                          key={key}
                          className="rounded-lg border border-white/[0.07] bg-white/[0.03] px-2.5 py-1 text-xs text-white/70"
                        >
                          {statLabel(key)}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="relative mt-5 grid grid-cols-3 gap-2 border-t border-white/[0.06] pt-4">
                    <MiniStat label="Platforms" value={game.platforms.join(", ").toUpperCase() || "PC"} />
                    <MiniStat label="Players" value={formatNumber(game._count.gameAccounts)} />
                    <MiniStat label="Challenges" value={formatNumber(game._count.challenges)} />
                  </div>
                </Card>
              ))}
            </div>
          )}

          <Card className="mt-10 p-6">
            <div className="flex flex-wrap items-center justify-between gap-6">
              <div className="min-w-0 max-w-xl">
                <h3 className="text-lg font-bold text-white">Want your game on Podium?</h3>
                <p className="mt-2 text-sm text-muted text-pretty">
                  We add titles where a publisher API or a licensed data partner can confirm match
                  results. Our connector layer is built so a new title is an adapter, not a rewrite —
                  tell us what you play and we&apos;ll tell you where it sits in the queue.
                </p>
              </div>
              <ButtonLink href="/support" variant="secondary">
                Request a title
              </ButtonLink>
            </div>
          </Card>
        </div>
      </section>
    </>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-2xs uppercase tracking-wider text-muted">{label}</p>
      <p className="tnum mt-1 truncate text-sm font-semibold text-white">{value}</p>
    </div>
  );
}
