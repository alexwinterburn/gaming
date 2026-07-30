import Link from "next/link";
import { Badge, StatusBadge } from "@/components/ui";
import { formatMoney } from "@/lib/money";
import { cn, formatCountdown } from "@/lib/utils";
import { describeObjective, type Objective } from "@/lib/challenges/objectives";

export type ChallengeCardData = {
  id: string;
  slug: string;
  title: string;
  format: "BENCHMARK" | "HEAD_TO_HEAD" | "TOURNAMENT";
  status: string;
  entryFeeCents: number;
  prizeCents: number;
  difficulty: number;
  maxEntrants: number;
  entrantCount: number;
  expiresAt: string | Date;
  objectives: Objective[];
  isFeatured?: boolean;
  game: { name: string; slug: string; accentHex: string };
};

const FORMAT_LABEL: Record<ChallengeCardData["format"], string> = {
  BENCHMARK: "Beat your benchmark",
  HEAD_TO_HEAD: "Head to head",
  TOURNAMENT: "Tournament",
};

const DIFFICULTY_LABEL = ["", "Casual", "Steady", "Sharp", "Hard", "Brutal"];

export function ChallengeCard({
  challenge,
  href,
  className,
}: {
  challenge: ChallengeCardData;
  href?: string;
  className?: string;
}) {
  const multiplier =
    challenge.entryFeeCents > 0
      ? challenge.prizeCents / challenge.entryFeeCents
      : null;
  const filled = challenge.maxEntrants > 1 ? challenge.entrantCount / challenge.maxEntrants : 0;
  const primary = challenge.objectives[0];
  const open = challenge.status === "OPEN";

  return (
    <Link
      href={href ?? `/app/challenge/${challenge.id}`}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-2xl border border-white/[0.07] bg-ink-900 p-5 transition-all duration-200",
        "hover:-translate-y-0.5 hover:border-white/15 hover:shadow-lift",
        challenge.isFeatured && "border-volt-400/25",
        className,
      )}
    >
      {/* Per-game accent wash keeps titles distinguishable at a glance. */}
      <div
        className="pointer-events-none absolute -right-16 -top-16 h-40 w-40 rounded-full opacity-[0.16] blur-2xl transition-opacity group-hover:opacity-30"
        style={{ backgroundColor: challenge.game.accentHex }}
        aria-hidden
      />

      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: challenge.game.accentHex }}
            />
            <span className="truncate text-2xs font-semibold uppercase tracking-wider text-muted">
              {challenge.game.name}
            </span>
          </div>
          <h3 className="mt-2 line-clamp-2 text-base font-bold leading-snug tracking-tight text-white">
            {challenge.title}
          </h3>
        </div>
        {challenge.isFeatured ? (
          <Badge tone="volt">Featured</Badge>
        ) : !open ? (
          <StatusBadge status={challenge.status} />
        ) : null}
      </div>

      <div className="relative mt-3 flex flex-wrap items-center gap-1.5">
        <Badge tone="muted">{FORMAT_LABEL[challenge.format]}</Badge>
        <Badge tone="muted">{DIFFICULTY_LABEL[challenge.difficulty] ?? "Steady"}</Badge>
      </div>

      {primary && (
        <p className="relative mt-3 line-clamp-2 text-sm text-white/60">
          {describeObjective(primary)}
          {challenge.objectives.length > 1 && (
            <span className="text-muted"> +{challenge.objectives.length - 1} more</span>
          )}
        </p>
      )}

      <div className="relative mt-auto flex items-end justify-between gap-4 pt-5">
        <div>
          <p className="label">Entry</p>
          <p className="tnum mt-0.5 text-lg font-bold text-white">
            {challenge.entryFeeCents === 0 ? "Free" : formatMoney(BigInt(challenge.entryFeeCents))}
          </p>
        </div>
        <div className="text-right">
          <p className="label">Prize</p>
          <p className="tnum mt-0.5 text-lg font-bold text-volt-300">
            {formatMoney(BigInt(challenge.prizeCents))}
          </p>
        </div>
      </div>

      <div className="relative mt-4 flex items-center justify-between gap-3 border-t border-white/[0.06] pt-3 text-xs text-muted">
        <span className="tnum">
          {multiplier && multiplier > 1 ? `${multiplier.toFixed(1)}× your entry` : "Skill-matched"}
        </span>
        <span className="flex items-center gap-3">
          {challenge.maxEntrants > 1 && (
            <span className="tnum">
              {challenge.entrantCount}/{challenge.maxEntrants}
              {filled > 0.8 && <span className="ml-1 text-prize-400">almost full</span>}
            </span>
          )}
          <span className={cn("tnum font-semibold", open ? "text-white/70" : "text-muted-soft")}>
            {open ? formatCountdown(challenge.expiresAt) : "Closed"}
          </span>
        </span>
      </div>
    </Link>
  );
}

export function ChallengeCardSkeleton() {
  return (
    <div className="rounded-2xl border border-white/[0.07] bg-ink-900 p-5">
      <div className="h-3 w-20 animate-pulse rounded bg-white/[0.06]" />
      <div className="mt-3 h-5 w-4/5 animate-pulse rounded bg-white/[0.06]" />
      <div className="mt-2 h-5 w-2/5 animate-pulse rounded bg-white/[0.06]" />
      <div className="mt-6 flex justify-between">
        <div className="h-9 w-16 animate-pulse rounded bg-white/[0.06]" />
        <div className="h-9 w-16 animate-pulse rounded bg-white/[0.06]" />
      </div>
    </div>
  );
}
