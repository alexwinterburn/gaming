import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { getWallet } from "@/lib/wallet/service";
import { getSkillSummaries } from "@/lib/skill/service";
import { formatMoney } from "@/lib/money";
import { formatRelative, formatCountdown } from "@/lib/utils";
import { parseObjectives, describeObjective } from "@/lib/challenges/objectives";
import {
  Alert,
  ButtonLink,
  Card,
  EmptyState,
  SectionHeading,
  StatusBadge,
} from "@/components/ui";
import { ChallengeCard, type ChallengeCardData } from "@/components/challenge-card";
import { SkillCard } from "@/components/app/skill-card";

export const metadata: Metadata = { title: "Dashboard" };
export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await requireUser();

  const skills = await getSkillSummaries(user.id);

  const [wallet, activeEntries, recommended, recentEvents, needsAction, linkedCount] =
    await Promise.all([
      getWallet(user.id),
      prisma.challengeEntry.findMany({
        where: { userId: user.id, status: { in: ["RESERVED", "ACTIVE", "SUBMITTED"] } },
        include: { challenge: { include: { game: true } } },
        orderBy: { joinedAt: "desc" },
        take: 6,
      }),
      prisma.challenge.findMany({
        where: {
          status: "OPEN",
          deletedAt: null,
          entries: { none: { userId: user.id } },
          ...skillGameFilter(skills),
        },
        include: { game: true },
        orderBy: [{ isFeatured: "desc" }, { expiresAt: "asc" }],
        take: 3,
      }),
      prisma.skillRatingEvent.findMany({
        where: { skillRating: { userId: user.id } },
        include: { skillRating: { include: { game: { select: { name: true, accentHex: true } } } } },
        orderBy: { createdAt: "desc" },
        take: 4,
      }),
      getActionItems(user.id, user.kycStatus),
      prisma.gameAccount.count({ where: { userId: user.id, status: "LINKED" } }),
    ]);

  const displayName = user.displayName ?? user.email.split("@")[0];

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      {/* ------------------------------------------------------- Greeting */}
      <div>
        <p className="label">{greeting()}</p>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
          {displayName}
        </h1>
      </div>

      {/* ------------------------------------------------ Action required */}
      {needsAction.length > 0 && (
        <div className="space-y-3">
          {needsAction.map((item) => (
            <Alert
              key={item.code}
              tone={item.tone}
              title={item.title}
              action={
                <ButtonLink href={item.href} size="sm" variant={item.tone === "danger" ? "danger" : "primary"}>
                  {item.cta}
                </ButtonLink>
              }
            >
              {item.body}
            </Alert>
          ))}
        </div>
      )}

      {/* -------------------------------------------------------- Balance */}
      <Card raised className="relative overflow-hidden p-6">
        <div className="pointer-events-none absolute inset-0 bg-volt-sheen opacity-60" aria-hidden />
        <div className="relative">
          <p className="label">Available balance</p>
          <p className="tnum mt-2 text-5xl font-extrabold tracking-tight text-white">
            {formatMoney(wallet.availableCents)}
          </p>

          <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <BalanceChip label="Reserved" value={formatMoney(wallet.reservedCents)} tone="prize" />
            <BalanceChip label="Pending payout" value={formatMoney(wallet.pendingCents)} tone="surge" />
            <BalanceChip label="Lifetime winnings" value={formatMoney(wallet.lifetimeWinningsCents)} tone="volt" />
          </div>

          <div className="mt-6 flex flex-wrap gap-3">
            <ButtonLink href="/app/wallet">Add funds</ButtonLink>
            <ButtonLink href="/app/withdraw" variant="secondary">
              Withdraw
            </ButtonLink>
          </div>

          {wallet.frozen && (
            <p className="mt-4 text-sm text-danger-400">
              {wallet.frozenReason ?? "Your wallet is on hold while we review your account."}
            </p>
          )}
        </div>
      </Card>

      {/* ------------------------------------------------- Active entries */}
      <section>
        <SectionHeading
          title="In progress"
          description={
            activeEntries.length > 0
              ? "Play your match before the window closes — we'll verify the result automatically."
              : undefined
          }
          action={
            activeEntries.length > 0 ? (
              <ButtonLink href="/app/challenges" variant="ghost" size="sm">
                View all
              </ButtonLink>
            ) : undefined
          }
        />

        {activeEntries.length === 0 ? (
          <Card className="mt-5">
            <EmptyState
              icon={
                <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v5l3 2" strokeLinecap="round" />
                </svg>
              }
              title="No challenges in progress"
              description={
                linkedCount === 0
                  ? "Link a game account to get your Skill Rating, then enter your first challenge."
                  : "Pick a challenge and your personal target is calculated the moment you enter."
              }
              action={
                <ButtonLink href={linkedCount === 0 ? "/app/link-games" : "/app/challenges"}>
                  {linkedCount === 0 ? "Link a game" : "Browse challenges"}
                </ButtonLink>
              }
            />
          </Card>
        ) : (
          <div className="mt-5 space-y-3">
            {activeEntries.map((entry) => {
              const objectives = parseObjectives(entry.targets);
              return (
                <Link
                  key={entry.id}
                  href={`/app/challenge/${entry.challengeId}`}
                  className="block rounded-2xl border border-white/[0.07] bg-ink-900 p-5 transition-all hover:-translate-y-0.5 hover:border-white/15"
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
                      </div>
                      <h3 className="mt-1.5 font-bold text-white">{entry.challenge.title}</h3>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={entry.status} />
                      <span className="tnum text-sm font-semibold text-white/70">
                        {formatCountdown(entry.challenge.expiresAt)}
                      </span>
                    </div>
                  </div>

                  {objectives.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {objectives.slice(0, 3).map((o, i) => (
                        <span
                          key={i}
                          className="rounded-lg border border-volt-400/20 bg-volt-400/[0.06] px-2.5 py-1 text-xs text-volt-300"
                        >
                          {describeObjective(o)}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="mt-4 flex justify-between border-t border-white/[0.06] pt-3 text-sm">
                    <span className="text-muted">
                      Entry {formatMoney(entry.entryFeeCents)} · held
                    </span>
                    <span className="tnum font-bold text-volt-300">
                      {formatMoney(entry.challenge.prizeCents)} to win
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      {/* ---------------------------------------------------- Skill cards */}
      {skills.length > 0 && (
        <section>
          <SectionHeading
            title="Your Skill Ratings"
            description="Targets in benchmark challenges are calculated from these numbers."
            action={
              <ButtonLink href="/app/link-games" variant="ghost" size="sm">
                Manage games
              </ButtonLink>
            }
          />
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {skills.map((skill) => (
              <SkillCard key={skill.gameId} skill={skill} />
            ))}
          </div>
        </section>
      )}

      {/* -------------------------------------------------- Rating events */}
      {recentEvents.length > 0 && (
        <section>
          <SectionHeading
            title="Why your rating moved"
            description="Every change, explained in plain English."
          />
          <Card className="mt-5 divide-y divide-white/[0.04]">
            {recentEvents.map((event) => (
              <div key={event.id} className="p-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: event.skillRating.game.accentHex }}
                      />
                      <span className="text-2xs font-semibold uppercase tracking-wider text-muted">
                        {event.skillRating.game.name}
                      </span>
                      <span className="text-2xs text-muted-soft">
                        {formatRelative(event.createdAt)}
                      </span>
                    </div>
                    <p className="mt-2 text-sm text-white/85 text-pretty">{event.summary}</p>
                  </div>
                  <span
                    className={`tnum shrink-0 text-lg font-bold ${
                      event.delta > 0 ? "text-volt-300" : event.delta < 0 ? "text-danger-400" : "text-muted"
                    }`}
                  >
                    {event.delta > 0 ? "+" : ""}
                    {Math.round(event.delta)}
                  </span>
                </div>

                {Array.isArray(event.reasons) && (event.reasons as { text: string; impact: number }[]).length > 0 && (
                  <ul className="mt-3 space-y-1.5 border-l-2 border-white/[0.06] pl-3">
                    {(event.reasons as { text: string; impact: number }[]).slice(0, 3).map((r, i) => (
                      <li key={i} className="flex justify-between gap-3 text-xs text-muted">
                        <span className="text-pretty">{r.text}</span>
                        {r.impact !== 0 && (
                          <span
                            className={`tnum shrink-0 font-semibold ${
                              r.impact > 0 ? "text-volt-300/80" : "text-danger-400/80"
                            }`}
                          >
                            {r.impact > 0 ? "+" : ""}
                            {Math.round(r.impact)}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </Card>
        </section>
      )}

      {/* ----------------------------------------------------- Recommended */}
      {recommended.length > 0 && (
        <section>
          <SectionHeading
            title="Picked for you"
            description="Open challenges on titles you've linked."
            action={
              <ButtonLink href="/app/challenges" variant="ghost" size="sm">
                Browse all
              </ButtonLink>
            }
          />
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {recommended.map((c) => (
              <ChallengeCard
                key={c.id}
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
        </section>
      )}
    </div>
  );
}

function BalanceChip({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: "prize" | "surge" | "volt";
}) {
  const colour = { prize: "text-prize-400", surge: "text-surge-400", volt: "text-volt-300" }[tone];
  return (
    <div>
      <p className="text-2xs uppercase tracking-wider text-muted">{label}</p>
      <p className={`tnum mt-0.5 font-bold ${colour}`}>{value}</p>
    </div>
  );
}

function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return "Late one";
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

/** Limits recommendations to titles the player has actually linked. */
function skillGameFilter(skills: { gameId: string }[]) {
  if (skills.length === 0) return {};
  return { gameId: { in: skills.map((s) => s.gameId) } };
}

type ActionItem = {
  code: string;
  tone: "volt" | "prize" | "danger" | "surge";
  title: string;
  body: string;
  href: string;
  cta: string;
};

async function getActionItems(userId: string, kycStatus: string): Promise<ActionItem[]> {
  const items: ActionItem[] = [];

  const [linkedGames, heldWithdrawal, pendingVerification, unresolvedFlags] = await Promise.all([
    prisma.gameAccount.count({ where: { userId, status: "LINKED" } }),
    prisma.withdrawalRequest.findFirst({
      where: { userId, status: "COMPLIANCE_HOLD" },
      select: { id: true },
    }),
    prisma.verificationCase.count({
      where: { userId, status: { in: ["MANUAL_REVIEW", "AUTO_FAILED"] } },
    }),
    prisma.fraudFlag.count({
      where: { userId, status: { in: ["OPEN", "INVESTIGATING"] }, severity: { in: ["HIGH", "CRITICAL"] } },
    }),
  ]);

  if (linkedGames === 0) {
    items.push({
      code: "link_game",
      tone: "volt",
      title: "Link a game to get your Skill Rating",
      body: "We need your verified match history to set fair targets. Read-only, and revocable any time.",
      href: "/app/link-games",
      cta: "Link now",
    });
  }

  if (heldWithdrawal) {
    items.push({
      code: "withdrawal_hold",
      tone: "prize",
      title: "Your withdrawal needs something from you",
      body: "One compliance check is outstanding. Open the request to see exactly which one.",
      href: "/app/withdraw",
      cta: "Review",
    });
  }

  if (kycStatus === "REJECTED") {
    items.push({
      code: "kyc_rejected",
      tone: "danger",
      title: "Identity verification was declined",
      body: "Support can tell you what was wrong with the submission and how to resubmit.",
      href: "/support",
      cta: "Get help",
    });
  }

  if (pendingVerification > 0) {
    items.push({
      code: "verification",
      tone: "surge",
      title: `${pendingVerification} result${pendingVerification === 1 ? "" : "s"} under review`,
      body: "We're checking these against publisher data. You can attach evidence while they're open.",
      href: "/app/challenges",
      cta: "View",
    });
  }

  if (unresolvedFlags > 0) {
    items.push({
      code: "risk",
      tone: "danger",
      title: "Your account is under review",
      body: "Play and withdrawals are paused while our team looks into recent activity.",
      href: "/support",
      cta: "Contact support",
    });
  }

  return items;
}
