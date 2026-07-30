import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { cn, formatRelative } from "@/lib/utils";
import { parseObjectives } from "@/lib/challenges/objectives";
import {
  Badge,
  ButtonLink,
  Card,
  EmptyState,
  SectionHeading,
  StatusBadge,
} from "@/components/ui";
import { ChallengeCard, type ChallengeCardData } from "@/components/challenge-card";

export const metadata: Metadata = { title: "Challenges" };
export const dynamic = "force-dynamic";

const TABS = [
  { key: "browse", label: "Browse" },
  { key: "active", label: "My entries" },
  { key: "history", label: "History" },
] as const;

export default async function AppChallengesPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; game?: string }>;
}) {
  const [user, params] = await Promise.all([requireUser(), searchParams]);
  const tab = (params.tab ?? "browse") as (typeof TABS)[number]["key"];

  const [games, linkedGameIds] = await Promise.all([
    prisma.game.findMany({ where: { isActive: true }, orderBy: { sortOrder: "asc" } }),
    prisma.gameAccount
      .findMany({ where: { userId: user.id, status: "LINKED" }, select: { gameId: true } })
      .then((rows) => rows.map((r) => r.gameId)),
  ]);

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        title="Challenges"
        description="Benchmark targets are personalised from your verified history the moment you enter."
      />

      <div className="flex gap-1 rounded-xl border border-white/[0.07] bg-white/[0.02] p-1">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`/app/challenges?tab=${t.key}${params.game ? `&game=${params.game}` : ""}`}
            className={cn(
              "flex-1 rounded-lg px-3 py-2 text-center text-sm font-medium transition-colors",
              tab === t.key ? "bg-white/[0.08] text-white" : "text-muted hover:text-white",
            )}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {tab === "browse" && (
        <BrowseTab userId={user.id} games={games} linkedGameIds={linkedGameIds} activeGame={params.game} />
      )}
      {tab === "active" && <EntriesTab userId={user.id} statuses={["RESERVED", "ACTIVE", "SUBMITTED"]} />}
      {tab === "history" && (
        <EntriesTab userId={user.id} statuses={["WON", "LOST", "VOID", "DISQUALIFIED"]} history />
      )}
    </div>
  );
}

async function BrowseTab({
  userId,
  games,
  linkedGameIds,
  activeGame,
}: {
  userId: string;
  games: { id: string; slug: string; name: string; accentHex: string }[];
  linkedGameIds: string[];
  activeGame?: string;
}) {
  const challenges = await prisma.challenge.findMany({
    where: {
      status: "OPEN",
      deletedAt: null,
      entries: { none: { userId } },
      ...(activeGame ? { game: { slug: activeGame } } : {}),
    },
    include: { game: true },
    orderBy: [{ isFeatured: "desc" }, { expiresAt: "asc" }],
    take: 48,
  });

  // Titles the player has linked come first — those are the only ones they can enter today.
  const sorted = [...challenges].sort((a, b) => {
    const aLinked = linkedGameIds.includes(a.gameId) ? 0 : 1;
    const bLinked = linkedGameIds.includes(b.gameId) ? 0 : 1;
    return aLinked - bLinked;
  });

  return (
    <>
      <div className="flex gap-2 overflow-x-auto scrollbar-thin pb-1">
        <FilterChip href="/app/challenges?tab=browse" active={!activeGame}>
          All games
        </FilterChip>
        {games.map((g) => (
          <FilterChip
            key={g.id}
            href={`/app/challenges?tab=browse&game=${g.slug}`}
            active={activeGame === g.slug}
            dot={g.accentHex}
            muted={!linkedGameIds.includes(g.id)}
          >
            {g.name}
          </FilterChip>
        ))}
      </div>

      {sorted.length === 0 ? (
        <Card>
          <EmptyState
            title="No open challenges here"
            description="Try another game, or check back shortly — new challenges are posted throughout the day."
            action={
              <ButtonLink href="/app/challenges?tab=browse" variant="secondary" size="sm">
                Clear filter
              </ButtonLink>
            }
          />
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {sorted.map((c) => (
            <div key={c.id} className="relative">
              {!linkedGameIds.includes(c.gameId) && (
                <span className="absolute right-3 top-3 z-10">
                  <Badge tone="muted">Link {c.game.name}</Badge>
                </span>
              )}
              <ChallengeCard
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
                className={!linkedGameIds.includes(c.gameId) ? "opacity-70" : undefined}
              />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

async function EntriesTab({
  userId,
  statuses,
  history,
}: {
  userId: string;
  statuses: string[];
  history?: boolean;
}) {
  const entries = await prisma.challengeEntry.findMany({
    where: { userId, status: { in: statuses as never } },
    include: {
      challenge: { include: { game: true } },
      verifications: { orderBy: { createdAt: "desc" }, take: 1 },
    },
    orderBy: { joinedAt: "desc" },
    take: 50,
  });

  if (entries.length === 0) {
    return (
      <Card>
        <EmptyState
          title={history ? "No settled challenges yet" : "Nothing in progress"}
          description={
            history
              ? "Once a challenge settles it'll show here with the full result breakdown."
              : "Enter a challenge and it'll appear here with your personal targets."
          }
          action={
            <ButtonLink href="/app/challenges?tab=browse" size="sm">
              Browse challenges
            </ButtonLink>
          }
        />
      </Card>
    );
  }

  return (
    <div className="space-y-3">
      {entries.map((entry) => {
        const verification = entry.verifications[0];
        const won = entry.status === "WON";
        return (
          <Link
            key={entry.id}
            href={`/app/challenge/${entry.challengeId}`}
            className={cn(
              "block rounded-2xl border bg-ink-900 p-5 transition-all hover:-translate-y-0.5 hover:border-white/15",
              won ? "border-volt-400/25" : "border-white/[0.07]",
            )}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: entry.challenge.game.accentHex }}
                  />
                  <span className="text-2xs font-semibold uppercase tracking-wider text-muted">
                    {entry.challenge.game.name}
                  </span>
                  <span className="text-2xs text-muted-soft">{formatRelative(entry.joinedAt)}</span>
                </div>
                <h3 className="mt-1.5 font-bold text-white">{entry.challenge.title}</h3>
              </div>
              <div className="flex flex-col items-end gap-1.5">
                <StatusBadge status={entry.status} />
                {verification && verification.status !== "APPROVED" && (
                  <span className="text-2xs text-muted">
                    Verification: {verification.status.replace(/_/g, " ").toLowerCase()}
                  </span>
                )}
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3 text-sm">
              <span className="text-muted">
                Entry {entry.entryFeeCents > 0n ? formatMoney(entry.entryFeeCents) : "Free"}
              </span>
              {entry.payoutCents > 0n ? (
                <span className="tnum font-bold text-volt-300">
                  Won {formatMoney(entry.payoutCents)}
                </span>
              ) : entry.status === "VOID" ? (
                <span className="text-muted">Refunded in full</span>
              ) : (
                <span className="tnum text-muted">
                  {formatMoney(entry.challenge.prizeCents)} prize
                </span>
              )}
            </div>
          </Link>
        );
      })}
    </div>
  );
}

function FilterChip({
  href,
  active,
  dot,
  muted,
  children,
}: {
  href: string;
  active: boolean;
  dot?: string;
  muted?: boolean;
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
        muted && !active && "opacity-50",
      )}
    >
      {dot && <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: dot }} />}
      {children}
    </Link>
  );
}
