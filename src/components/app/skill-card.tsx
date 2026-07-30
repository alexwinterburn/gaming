import Link from "next/link";
import { Badge, Card, Progress } from "@/components/ui";
import { statLabel, formatStatValue } from "@/lib/challenges/objectives";
import { cn } from "@/lib/utils";
import type { SkillSummary } from "@/lib/skill/service";

const FORM_COPY = {
  rising: { label: "In form", tone: "volt" as const, arrow: "▲" },
  steady: { label: "Steady", tone: "muted" as const, arrow: "—" },
  falling: { label: "Cooling", tone: "danger" as const, arrow: "▼" },
};

export function SkillCard({ skill, compact }: { skill: SkillSummary; compact?: boolean }) {
  const form = FORM_COPY[skill.form];
  const benchmarkEntries = Object.entries(skill.benchmarks).slice(0, 3);

  return (
    <Card className="relative overflow-hidden p-5">
      <div
        className="pointer-events-none absolute -right-12 -top-12 h-32 w-32 rounded-full opacity-[0.18] blur-2xl"
        style={{ backgroundColor: skill.accentHex }}
        aria-hidden
      />

      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: skill.accentHex }} />
            <span className="truncate text-2xs font-semibold uppercase tracking-wider text-muted">
              {skill.gameName}
            </span>
          </div>
          <p className="tnum mt-2 text-3xl font-extrabold tracking-tight text-white">
            {skill.rating}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <Badge tone={skill.tier === "ELITE" || skill.tier === "DIAMOND" ? "volt" : "neutral"}>
            {skill.tier}
          </Badge>
          <span
            className={cn(
              "tnum text-xs font-semibold",
              skill.form === "rising"
                ? "text-volt-300"
                : skill.form === "falling"
                  ? "text-danger-400"
                  : "text-muted",
            )}
          >
            {form.arrow} {Math.abs(Math.round(skill.trend))}
          </span>
        </div>
      </div>

      {skill.nextTier && (
        <div className="relative mt-4">
          <div className="mb-1.5 flex justify-between text-xs text-muted">
            <span>To {skill.nextTier}</span>
            <span className="tnum">{Math.round(skill.tierPct * 100)}%</span>
          </div>
          <Progress value={skill.tierPct} />
        </div>
      )}

      {!compact && (
        <>
          <div className="relative mt-4 grid grid-cols-2 gap-2">
            <MiniMetric
              label="Confidence"
              value={skill.confidence.toFixed(2)}
              hint={skill.established ? "Established" : "Building"}
              tone={skill.confidence >= 0.7 ? "good" : "neutral"}
            />
            <MiniMetric label="Matches rated" value={String(skill.matchesRated)} />
          </div>

          {benchmarkEntries.length > 0 && (
            <div className="relative mt-4 border-t border-white/[0.06] pt-4">
              <p className="label mb-2">Your benchmarks</p>
              <div className="space-y-1.5">
                {benchmarkEntries.map(([key, value]) => (
                  <div key={key} className="flex justify-between text-sm">
                    <span className="text-muted">{statLabel(key)}</span>
                    <span className="tnum font-semibold text-white">
                      {formatStatValue(key, value)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!skill.established && (
            <p className="relative mt-4 rounded-lg bg-white/[0.03] p-2.5 text-xs text-muted text-pretty">
              Play {Math.max(1, 12 - skill.matchesRated)} more verified match
              {12 - skill.matchesRated === 1 ? "" : "es"} to establish this rating and unlock
              higher-value challenges.
            </p>
          )}
        </>
      )}

      <Link
        href={`/app/challenges?game=${skill.gameSlug}`}
        className="relative mt-4 block text-sm font-medium text-volt-300 hover:underline"
      >
        Find {skill.gameName} challenges →
      </Link>
    </Card>
  );
}

function MiniMetric({
  label,
  value,
  hint,
  tone = "neutral",
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "neutral" | "good";
}) {
  return (
    <div className="rounded-lg bg-white/[0.03] p-3">
      <p className="text-2xs uppercase tracking-wider text-muted">{label}</p>
      <p className={cn("tnum mt-1 text-lg font-bold", tone === "good" ? "text-volt-300" : "text-white")}>
        {value}
      </p>
      {hint && <p className="text-2xs text-muted-soft">{hint}</p>}
    </div>
  );
}
