import type { Metadata } from "next";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { ButtonLink, Card, EmptyState, SectionHeading } from "@/components/ui";
import { ChallengeCard, type ChallengeCardData } from "@/components/challenge-card";
import { parseObjectives } from "@/lib/challenges/objectives";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Challenges",
  description: "Browse open skill-based challenges across every supported title.",
};

export const dynamic = "force-dynamic";

const FORMATS = [
  { key: "", label: "All formats" },
  { key: "BENCHMARK", label: "Benchmark" },
  { key: "HEAD_TO_HEAD", label: "Head to head" },
  { key: "TOURNAMENT", label: "Tournament" },
] as const;

export default async function ChallengesPage({
  searchParams,
}: {
  searchParams: Promise<{ game?: string; format?: string }>;
}) {
  const params = await searchParams;

  const [games, challenges, totals] = await Promise.all([
    prisma.game.findMany({ where: { isActive: true }, orderBy: { sortOrder: "asc" } }),
    prisma.challenge.findMany({
      where: {
        status: "OPEN",
        deletedAt: null,
        ...(params.game ? { game: { slug: params.game } } : {}),
        ...(params.format ? { format: params.format as never } : {}),
      },
      include: { game: true },
      orderBy: [{ isFeatured: "desc" }, { expiresAt: "asc" }],
      take: 60,
    }),
    prisma.challenge.aggregate({
      where: { status: "OPEN", deletedAt: null },
      _sum: { prizeCents: true },
      _count: true,
    }),
  ]);

  const activeGame = params.game ?? "";
  const activeFormat = params.format ?? "";

  const buildHref = (next: { game?: string; format?: string }) => {
    const sp = new URLSearchParams();
    const game = next.game ?? activeGame;
    const format = next.format ?? activeFormat;
    if (game) sp.set("game", game);
    if (format) sp.set("format", format);
    const qs = sp.toString();
    return qs ? `/challenges?${qs}` : "/challenges";
  };

  return (
    <>
      <section className="border-b border-white/[0.06] py-12">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <SectionHeading
            eyebrow={`${totals._count} open now`}
            title="Challenge marketplace"
            description={`${formatMoney(totals._sum.prizeCents ?? 0n)} in prizes currently available. Entry fees and objectives are shown before you commit anything.`}
            action={
              <ButtonLink href="/signup" size="sm">
                Sign up to enter
              </ButtonLink>
            }
          />

          <div className="mt-8 space-y-3">
            <Filters label="Game">
              <FilterChip href={buildHref({ game: "" })} active={!activeGame}>
                All games
              </FilterChip>
              {games.map((g) => (
                <FilterChip
                  key={g.id}
                  href={buildHref({ game: g.slug })}
                  active={activeGame === g.slug}
                  dot={g.accentHex}
                >
                  {g.name}
                </FilterChip>
              ))}
            </Filters>

            <Filters label="Format">
              {FORMATS.map((f) => (
                <FilterChip
                  key={f.key}
                  href={buildHref({ format: f.key })}
                  active={activeFormat === f.key}
                >
                  {f.label}
                </FilterChip>
              ))}
            </Filters>
          </div>
        </div>
      </section>

      <section className="py-12">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          {challenges.length === 0 ? (
            <Card>
              <EmptyState
                icon={
                  <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M4 6h16M4 12h10M4 18h7" strokeLinecap="round" />
                  </svg>
                }
                title="Nothing matches those filters"
                description="Try a different game or format — new challenges are posted throughout the day."
                action={
                  <ButtonLink href="/challenges" variant="secondary" size="sm">
                    Clear filters
                  </ButtonLink>
                }
              />
            </Card>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {challenges.map((c) => (
                <ChallengeCard
                  key={c.id}
                  href={`/signup?next=/app/challenge/${c.id}`}
                  challenge={
                    {
                      id: c.id,
                      slug: c.slug,
                      title: c.title,
                      format: c.format,
                      status: c.status,
                      entryFeeCents: Number(c.entryFeeCents),
                      prizeCents: Number(c.prizeCents),
                      difficulty: c.difficulty,
                      maxEntrants: c.maxEntrants,
                      entrantCount: c.entrantCount,
                      expiresAt: c.expiresAt,
                      objectives: parseObjectives(c.objectives),
                      isFeatured: c.isFeatured,
                      game: { name: c.game.name, slug: c.game.slug, accentHex: c.game.accentHex },
                    } satisfies ChallengeCardData
                  }
                />
              ))}
            </div>
          )}

          <Card className="mt-10 p-6 text-center">
            <p className="text-sm text-muted text-pretty">
              Benchmark targets shown after you enter are calculated from your own verified match
              history. Create an account and link a game to see yours.
            </p>
            <ButtonLink href="/signup" size="sm" className="mt-4">
              Get your Skill Rating
            </ButtonLink>
          </Card>
        </div>
      </section>
    </>
  );
}

function Filters({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="label hidden w-16 shrink-0 sm:block">{label}</span>
      <div className="flex flex-1 gap-2 overflow-x-auto scrollbar-thin pb-1">{children}</div>
    </div>
  );
}

function FilterChip({
  href,
  active,
  dot,
  children,
}: {
  href: string;
  active: boolean;
  dot?: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors",
        active
          ? "border-volt-400/40 bg-volt-400/10 text-volt-300"
          : "border-white/[0.08] bg-white/[0.02] text-white/60 hover:border-white/20 hover:text-white",
      )}
    >
      {dot && <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: dot }} />}
      {children}
    </Link>
  );
}
