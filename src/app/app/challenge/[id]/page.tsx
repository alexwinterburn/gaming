import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { getWallet } from "@/lib/wallet/service";
import { getChallengeForUser, previewChallengeForUser } from "@/lib/challenges/service";
import { formatMoney } from "@/lib/money";
import { cn, formatCountdown, formatDate, formatRelative } from "@/lib/utils";
import {
  describeObjective,
  evaluateObjectives,
  formatStatValue,
  parseObjectives,
  statLabel,
  type ResolvedObjective,
} from "@/lib/challenges/objectives";
import {
  Alert,
  Avatar,
  Badge,
  Card,
  DetailRow,
  Divider,
  Progress,
  StatusBadge,
} from "@/components/ui";
import { ChallengeActions } from "@/components/app/challenge-actions";
import { OddsPanel } from "@/components/app/odds-panel";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const challenge = await prisma.challenge.findFirst({
    where: { OR: [{ id }, { slug: id }] },
    select: { title: true },
  });
  return { title: challenge?.title ?? "Challenge" };
}

const FORMAT_COPY = {
  BENCHMARK: {
    label: "Beat your benchmark",
    body: "Your target is calculated from your own verified history. Hit it and the prize is yours — regardless of how anyone else does.",
  },
  HEAD_TO_HEAD: {
    label: "Head to head",
    body: "Highest score takes the pot. Every entrant is measured against their own benchmark, so the matchup is fair across skill levels.",
  },
  TOURNAMENT: {
    label: "Tournament",
    body: "Everyone is ranked by benchmark-relative performance. The prize pool is split by finishing position.",
  },
};

export default async function ChallengeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [user, { id }] = await Promise.all([requireUser(), params]);
  const result = await getChallengeForUser(id, user.id);
  if (!result) notFound();

  const { challenge, myEntry } = result;

  // Prices the challenge for this player through the same path entry uses, so
  // the odds shown here are exactly the odds they get.
  const preview = await previewChallengeForUser({ userId: user.id, challengeId: challenge.id });

  const [wallet, linkedAccount, rating, verification] = await Promise.all([
    getWallet(user.id),
    prisma.gameAccount.findUnique({
      where: { userId_gameId: { userId: user.id, gameId: challenge.gameId } },
    }),
    prisma.skillRating.findUnique({
      where: { userId_gameId: { userId: user.id, gameId: challenge.gameId } },
    }),
    myEntry
      ? prisma.verificationCase.findFirst({
          where: { entryId: myEntry.id },
          orderBy: { createdAt: "desc" },
          include: { evidence: true },
        })
      : Promise.resolve(null),
  ]);

  const objectives = parseObjectives(challenge.objectives);
  const myTargets = (myEntry?.targets ?? []) as unknown as ResolvedObjective[];
  const achieved = (myEntry?.achieved ?? {}) as Record<string, number>;
  const evaluation =
    myTargets.length > 0 ? evaluateObjectives(myTargets, achieved) : null;

  const format = FORMAT_COPY[challenge.format];
  const isLeaderboard = challenge.format !== "BENCHMARK" && challenge.entries.length > 0;

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <Link
        href="/app/challenges"
        className="inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-white"
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        All challenges
      </Link>

      {/* ---------------------------------------------------------- Header */}
      <div className="relative mt-4 overflow-hidden rounded-2xl border border-white/[0.07] bg-ink-900 p-6">
        <div
          className="pointer-events-none absolute -right-20 -top-20 h-56 w-56 rounded-full opacity-[0.16] blur-3xl"
          style={{ backgroundColor: challenge.game.accentHex }}
          aria-hidden
        />
        <div className="relative">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: challenge.game.accentHex }}
            />
            <span className="text-2xs font-semibold uppercase tracking-wider text-muted">
              {challenge.game.name}
            </span>
            <Badge tone="muted">{format.label}</Badge>
            <StatusBadge status={challenge.status} />
            {challenge.isFeatured && <Badge tone="volt">Featured</Badge>}
          </div>

          <h1 className="mt-3 text-3xl font-extrabold tracking-tight text-white sm:text-4xl text-balance">
            {challenge.title}
          </h1>
          <p className="mt-3 max-w-2xl text-white/70 text-pretty">{challenge.description}</p>

          <div className="mt-6 flex flex-wrap gap-x-8 gap-y-3">
            <HeaderStat label="Prize" value={formatMoney(challenge.prizeCents)} tone="volt" />
            <HeaderStat
              label="Entry"
              value={challenge.entryFeeCents > 0n ? formatMoney(challenge.entryFeeCents) : "Free"}
            />
            <HeaderStat
              label={challenge.status === "OPEN" ? "Closes in" : "Closed"}
              value={
                challenge.status === "OPEN"
                  ? formatCountdown(challenge.expiresAt)
                  : formatDate(challenge.expiresAt)
              }
            />
            {challenge.maxEntrants > 1 && (
              <HeaderStat
                label="Entrants"
                value={`${challenge.entrantCount}/${challenge.maxEntrants}`}
              />
            )}
          </div>
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_360px]">
        {/* ------------------------------------------------------- Main */}
        <div className="space-y-6 lg:order-1">
          {/* Objectives / your targets */}
          <Card className="p-5">
            <h2 className="text-base font-bold text-white">
              {myEntry ? "Your targets" : "What you'll need to do"}
            </h2>
            <p className="mt-1 text-sm text-muted text-pretty">
              {myEntry
                ? "Frozen at the moment you entered — these cannot change while you play."
                : "Benchmark targets are calculated from your own history when you enter."}
            </p>

            <div className="mt-5 space-y-3">
              {(myEntry ? myTargets : objectives).map((objective, i) => {
                const outcome = evaluation?.outcomes[i];
                return (
                  <div
                    key={i}
                    className={cn(
                      "rounded-xl border p-4",
                      outcome?.met
                        ? "border-volt-400/30 bg-volt-400/[0.06]"
                        : outcome && outcome.actual !== null
                          ? "border-danger-500/25 bg-danger-500/[0.05]"
                          : "border-white/[0.07] bg-white/[0.02]",
                    )}
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white">
                          {describeObjective(objective)}
                        </p>
                        {objective.optional && (
                          <span className="mt-1 inline-block text-2xs uppercase tracking-wider text-muted">
                            Optional
                          </span>
                        )}
                      </div>
                      {outcome && outcome.actual !== null && (
                        <span
                          className={cn(
                            "tnum shrink-0 text-sm font-bold",
                            outcome.met ? "text-volt-300" : "text-danger-400",
                          )}
                        >
                          {formatStatValue(objective.stat, outcome.actual)}
                        </span>
                      )}
                    </div>

                    {outcome && outcome.target !== null && (
                      <div className="mt-3">
                        <div className="mb-1.5 flex justify-between text-xs text-muted">
                          <span>
                            Target {formatStatValue(objective.stat, outcome.target)}
                          </span>
                          <span className="tnum">
                            {outcome.actual !== null
                              ? `${Math.round(Math.min(outcome.progress, 1.5) * 100)}%`
                              : "Not played"}
                          </span>
                        </div>
                        <Progress
                          value={Math.min(outcome.progress, 1)}
                          tone={outcome.met ? "volt" : "prize"}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {evaluation && Object.keys(achieved).length > 0 && (
              <div className="mt-5 border-t border-white/[0.06] pt-4">
                <p className="label mb-2">Your match</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {Object.entries(achieved)
                    .slice(0, 6)
                    .map(([key, value]) => (
                      <div key={key} className="rounded-lg bg-white/[0.03] p-2.5">
                        <p className="text-2xs uppercase tracking-wider text-muted">
                          {statLabel(key)}
                        </p>
                        <p className="tnum mt-0.5 font-bold text-white">
                          {formatStatValue(key, value)}
                        </p>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </Card>

          {/* Verification */}
          {verification && (
            <Card className="p-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-base font-bold text-white">Verification</h2>
                <StatusBadge status={verification.status} />
              </div>

              {verification.reviewNote && (
                <p className="mt-3 rounded-lg bg-white/[0.03] p-3 text-sm text-white/75 text-pretty">
                  {verification.reviewNote}
                </p>
              )}

              {Array.isArray(verification.autoChecks) && (
                <ul className="mt-4 space-y-2">
                  {(verification.autoChecks as { rule: string; label: string; passed: boolean; detail: string }[]).map(
                    (check) => (
                      <li key={check.rule} className="flex gap-3 text-sm">
                        <span
                          className={cn(
                            "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold",
                            check.passed
                              ? "bg-volt-400/20 text-volt-300"
                              : "bg-danger-500/20 text-danger-400",
                          )}
                        >
                          {check.passed ? "✓" : "✕"}
                        </span>
                        <span className="min-w-0">
                          <span className="font-medium text-white">{check.label}</span>
                          <span className="block text-xs text-muted text-pretty">{check.detail}</span>
                        </span>
                      </li>
                    ),
                  )}
                </ul>
              )}

              {verification.evidence.length > 0 && (
                <p className="mt-4 text-xs text-muted">
                  {verification.evidence.length} piece
                  {verification.evidence.length === 1 ? "" : "s"} of evidence attached.
                </p>
              )}
            </Card>
          )}

          {/* Leaderboard */}
          {isLeaderboard && (
            <Card className="p-5">
              <h2 className="text-base font-bold text-white">Standings</h2>
              <ul className="mt-4 divide-y divide-white/[0.04]">
                {challenge.entries.slice(0, 20).map((entry, i) => (
                  <li
                    key={entry.id}
                    className={cn(
                      "flex items-center gap-3 py-3",
                      entry.userId === user.id && "-mx-2 rounded-lg bg-volt-400/[0.06] px-2",
                    )}
                  >
                    <span className="tnum w-6 shrink-0 text-sm font-bold text-muted">
                      {entry.placement ?? i + 1}
                    </span>
                    <Avatar
                      name={entry.user.profile?.displayName ?? "Player"}
                      src={entry.user.profile?.avatarUrl}
                      size="sm"
                    />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-white">
                      {entry.user.profile?.displayName ?? "Player"}
                      {entry.userId === user.id && (
                        <span className="ml-2 text-2xs text-volt-300">you</span>
                      )}
                    </span>
                    <span className="tnum shrink-0 text-sm text-muted">
                      {entry.score !== null ? `${Math.round(entry.score * 100)}%` : "—"}
                    </span>
                    {entry.payoutCents > 0n && (
                      <span className="tnum shrink-0 text-sm font-bold text-volt-300">
                        {formatMoney(entry.payoutCents)}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {/* Rules */}
          <Card className="p-5">
            <h2 className="text-base font-bold text-white">Rules &amp; eligibility</h2>
            <p className="mt-2 text-sm text-muted text-pretty">{format.body}</p>
            <Divider className="my-4" />
            <div className="space-y-1">
              <DetailRow label="Format">{format.label}</DetailRow>
              <DetailRow label="Difficulty">
                {["", "Casual", "Steady", "Sharp", "Hard", "Brutal"][challenge.difficulty]}
              </DetailRow>
              <DetailRow label="Platform fee">{challenge.rakeBps / 100}% of entry pool</DetailRow>
              {challenge.minSkillRating !== null && (
                <DetailRow label="Minimum rating">{challenge.minSkillRating}</DetailRow>
              )}
              {challenge.maxSkillRating !== null && (
                <DetailRow label="Maximum rating">{challenge.maxSkillRating}</DetailRow>
              )}
              <DetailRow label="Opens">{formatDate(challenge.opensAt, true)}</DetailRow>
              <DetailRow label="Closes">{formatDate(challenge.expiresAt, true)}</DetailRow>
              {challenge.creator?.profile && (
                <DetailRow label="Created by">{challenge.creator.profile.displayName}</DetailRow>
              )}
            </div>

            <Alert tone="neutral" className="mt-4">
              <p className="text-xs text-pretty">
                Matches must be played in a verifiable mode on your linked account, inside the
                challenge window. Custom games, private lobbies and modified clients can&apos;t be
                verified and won&apos;t count.
              </p>
            </Alert>
          </Card>
        </div>

        {/* ------------------------------------------------------ Sidebar */}
        <div className="space-y-4 lg:order-2">
          <ChallengeActions
            challengeId={challenge.id}
            entryFeeCents={Number(challenge.entryFeeCents)}
            prizeCents={Number(challenge.prizeCents)}
            availableCents={Number(wallet.availableCents)}
            entryStatus={myEntry?.status ?? null}
            challengeStatus={challenge.status}
            canLeave={challenge.status === "OPEN"}
            hasLinkedAccount={linkedAccount?.status === "LINKED"}
            gameName={challenge.game.name}
          />

          {!myEntry && preview && (
            <OddsPanel
              winProbability={preview.winProbability}
              targets={preview.targets}
              payoutMultiple={preview.economics.payoutMultiple}
              format={challenge.format}
            />
          )}

          {myEntry && myEntry.modelledWinProbability !== null && (
            <OddsPanel
              winProbability={myEntry.modelledWinProbability}
              targets={myTargets}
              payoutMultiple={
                myEntry.entryFeeCents > 0n
                  ? Number(challenge.prizeCents) / Number(myEntry.entryFeeCents)
                  : undefined
              }
              format={challenge.format}
            />
          )}

          {rating && (
            <Card className="p-5">
              <p className="label">Your {challenge.game.name} rating</p>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="tnum text-3xl font-extrabold text-white">
                  {Math.round(rating.rating)}
                </span>
                <Badge tone={rating.confidence >= 0.7 ? "volt" : "prize"}>{rating.tier}</Badge>
              </div>
              <div className="mt-4 space-y-1">
                <DetailRow label="Confidence">{rating.confidence.toFixed(2)}</DetailRow>
                <DetailRow label="Matches rated">{rating.matchesRated}</DetailRow>
                <DetailRow label="Form">
                  <span
                    className={cn(
                      rating.trend > 8
                        ? "text-volt-300"
                        : rating.trend < -8
                          ? "text-danger-400"
                          : "text-muted",
                    )}
                  >
                    {rating.trend > 0 ? "+" : ""}
                    {Math.round(rating.trend)}
                  </span>
                </DetailRow>
              </div>
              {rating.confidence < 0.5 && (
                <p className="mt-3 rounded-lg bg-white/[0.03] p-2.5 text-xs text-muted text-pretty">
                  Your rating is still settling, so targets are pulled toward your average in both
                  directions. Play more verified matches to sharpen it.
                </p>
              )}
            </Card>
          )}

          {myEntry && (
            <Card className="p-5">
              <p className="label">Your entry</p>
              <div className="mt-3 space-y-1">
                <DetailRow label="Status">
                  <StatusBadge status={myEntry.status} />
                </DetailRow>
                <DetailRow label="Entered">{formatRelative(myEntry.joinedAt)}</DetailRow>
                <DetailRow label="Entry fee">
                  {myEntry.entryFeeCents > 0n ? formatMoney(myEntry.entryFeeCents) : "Free"}
                </DetailRow>
                {myEntry.skillRatingAtEntry && (
                  <DetailRow label="Rating at entry">
                    {Math.round(myEntry.skillRatingAtEntry)}
                  </DetailRow>
                )}
                {myEntry.payoutCents > 0n && (
                  <DetailRow label="Paid out">
                    <span className="text-volt-300">{formatMoney(myEntry.payoutCents)}</span>
                  </DetailRow>
                )}
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function HeaderStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "volt";
}) {
  return (
    <div>
      <p className="label">{label}</p>
      <p
        className={cn(
          "tnum mt-1 text-xl font-bold",
          tone === "volt" ? "text-volt-300" : "text-white",
        )}
      >
        {value}
      </p>
    </div>
  );
}
