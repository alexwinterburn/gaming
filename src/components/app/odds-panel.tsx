import { Badge, Card, Progress } from "@/components/ui";
import { cn, pct } from "@/lib/utils";
import { formatStatValue, statLabel, type ResolvedObjective } from "@/lib/challenges/objectives";

/**
 * "Your shot at this."
 *
 * We show players the real modelled probability rather than hiding it. Two
 * reasons: it is the single most useful number for deciding whether to enter,
 * and publishing it is what makes the claim that targets are personalised
 * checkable rather than marketing.
 */

function bandFor(p: number): { label: string; tone: "volt" | "surge" | "prize" | "danger"; copy: string } {
  if (p >= 0.45) return { label: "Well within reach", tone: "volt", copy: "You clear this in most matches." };
  if (p >= 0.3) return { label: "A real shot", tone: "volt", copy: "Roughly one in three of your matches gets there." };
  if (p >= 0.2) return { label: "A stretch", tone: "surge", copy: "You'll need a good game, not a perfect one." };
  if (p >= 0.12) return { label: "Hard", tone: "prize", copy: "This is near the top of your range." };
  return { label: "Long shot", tone: "danger", copy: "Only your very best matches reach this." };
}

export function OddsPanel({
  winProbability,
  targets,
  payoutMultiple,
  format = "BENCHMARK",
  className,
}: {
  winProbability: number | null;
  targets: ResolvedObjective[];
  payoutMultiple?: number;
  /**
   * Only a benchmark challenge is pass/fail on the objectives, so only there
   * does "cleared every target" mean "won". Tournaments and head-to-heads pay
   * by placement — a player can be paid without clearing everything — so the
   * same number must not be labelled as their chance of winning.
   */
  format?: "BENCHMARK" | "HEAD_TO_HEAD" | "TOURNAMENT";
  className?: string;
}) {
  if (winProbability === null) {
    return (
      <Card className={cn("p-5", className)}>
        <p className="label">Your odds</p>
        <p className="mt-2 text-sm text-muted text-pretty">
          We need more verified matches from you on this title before we can set a fair target or
          quote honest odds. Play a few more and check back.
        </p>
      </Card>
    );
  }

  const band = bandFor(winProbability);
  const oneIn = winProbability > 0 ? Math.round(1 / winProbability) : 0;
  const isBenchmark = format === "BENCHMARK";

  return (
    <Card className={cn("p-5", className)}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="label">
            {isBenchmark ? "Your shot at this" : "Chance of clearing every target"}
          </p>
          <p className="tnum mt-1 text-4xl font-extrabold tracking-tight text-white">
            {pct(winProbability)}
          </p>
          <p className="mt-0.5 text-xs text-muted">
            about 1 in {oneIn} of your matches
          </p>
        </div>
        <Badge tone={band.tone}>{band.label}</Badge>
      </div>

      <Progress value={winProbability} tone={band.tone} className="mt-4" />
      <p className="mt-2 text-sm text-muted text-pretty">{band.copy}</p>

      {!isBenchmark && (
        <p className="mt-3 rounded-lg border border-surge-500/20 bg-surge-500/[0.06] p-3 text-xs text-white/70 text-pretty">
          {format === "TOURNAMENT"
            ? "This is a leaderboard, not pass/fail — you're ranked against every entrant on benchmark-relative performance, so you can finish in the money without clearing every target. Treat this as a floor."
            : "This is head to head — the higher score takes the pot, so you can win without clearing every target. Treat this as a floor."}
        </p>
      )}

      {isBenchmark && payoutMultiple !== undefined && payoutMultiple > 0 && (
        <p className="mt-3 rounded-lg bg-white/[0.03] p-3 text-xs text-muted text-pretty">
          Paying {payoutMultiple.toFixed(1)}× your entry at a {pct(winProbability)} hit rate.
          Break-even for you sits at {pct(1 / payoutMultiple)} — above that you&apos;re ahead in the
          long run, below it the platform is.
        </p>
      )}

      <div className="mt-5 space-y-3 border-t border-white/[0.06] pt-4">
        <p className="label">How each target was set</p>
        {targets.map((target, i) => (
          <TargetBreakdown key={`${target.stat}-${i}`} target={target} />
        ))}
      </div>
    </Card>
  );
}

function TargetBreakdown({ target }: { target: ResolvedObjective }) {
  if (target.target === null) {
    return (
      <div className="rounded-lg bg-white/[0.03] p-3">
        <p className="text-sm font-medium text-white">{statLabel(target.stat)}</p>
        <p className="mt-1 text-xs text-muted text-pretty">
          {target.unresolvedReason ?? "Not enough history yet."}
        </p>
      </div>
    );
  }

  const basis = target.basis;

  return (
    <div className="rounded-lg bg-white/[0.03] p-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium text-white">{statLabel(target.stat)}</span>
        <span className="tnum text-sm font-bold text-volt-300">
          {formatStatValue(target.stat, target.target)}
        </span>
      </div>

      {basis && (
        <div className="mt-2 grid grid-cols-3 gap-2 text-center">
          <MicroStat label="Your avg" value={formatStatValue(target.stat, basis.effectiveMean)} />
          <MicroStat label="Your best" value={formatStatValue(target.stat, basis.ceiling)} />
          <MicroStat label="From" value={`${basis.samples} games`} />
        </div>
      )}

      {target.explanation && (
        <p className="mt-2 text-xs text-muted text-pretty">{target.explanation}</p>
      )}

      {basis?.sandbagAdjusted && (
        <p className="mt-2 text-xs text-prize-400 text-pretty">
          Your recent games sit well below what you&apos;ve already proven you can do, so this
          target leans on your best rather than your last few.
        </p>
      )}
    </div>
  );
}

function MicroStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded bg-white/[0.03] py-1.5">
      <p className="tnum text-xs font-semibold text-white">{value}</p>
      <p className="text-[10px] uppercase tracking-wider text-muted-soft">{label}</p>
    </div>
  );
}
