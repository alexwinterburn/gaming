"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Badge, Button, Card, Input, Select, Textarea } from "@/components/ui";
import { api, ApiError, errorMessage } from "@/lib/client/api";
import { describeObjective, statLabel, type Objective } from "@/lib/challenges/objectives";
import {
  DEFAULT_HOUSE_CONFIG,
  economicsFor,
  perObjectiveProbability,
  probabilityForMargin,
} from "@/lib/skill/house";
import { formatMoney } from "@/lib/money";
import { pct } from "@/lib/utils";

type Draft = {
  gameId: string;
  title: string;
  description: string;
  format: "BENCHMARK" | "HEAD_TO_HEAD" | "TOURNAMENT";
  entryFee: string;
  prize: string;
  difficulty: string;
  maxEntrants: string;
  durationHours: string;
  rakeBps: string;
  targetMarginBps: string;
};

const EMPTY_OBJECTIVE: Objective = { stat: "kills", op: "gte", benchmarkMultiplier: 1.15, weight: 1 };

export function CreateChallengeForm({
  games,
}: {
  games: { id: string; name: string; statKeys: string[] }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>({
    gameId: games[0]?.id ?? "",
    title: "",
    description: "",
    format: "BENCHMARK",
    entryFee: "5",
    prize: "20",
    difficulty: "3",
    maxEntrants: "1",
    durationHours: "48",
    rakeBps: "1000",
    targetMarginBps: String(DEFAULT_HOUSE_CONFIG.targetMarginBps),
  });
  const [objectives, setObjectives] = useState<Objective[]>([EMPTY_OBJECTIVE]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [created, setCreated] = useState<string | null>(null);

  const game = games.find((g) => g.id === draft.gameId);
  const availableStats = game?.statKeys.length ? game.statKeys : ["kills", "deaths", "kd", "damage"];

  // Live house economics. This is the number that decides whether the challenge
  // is a business or a giveaway, so it updates as the operator types.
  const entryCents = Math.round(Number.parseFloat(draft.entryFee || "0") * 100);
  const prizeCents = Math.round(Number.parseFloat(draft.prize || "0") * 100);
  const marginBps = Number.parseInt(draft.targetMarginBps, 10) || 0;

  const targetHitRate =
    entryCents > 0 && prizeCents > 0
      ? probabilityForMargin(entryCents, prizeCents, marginBps)
      : 0.35;

  const economics = economicsFor({
    entryFeeCents: entryCents,
    prizeCents: prizeCents,
    winProbability: targetHitRate,
  });

  const perObjective = perObjectiveProbability(
    targetHitRate,
    Math.max(objectives.length, 1),
    DEFAULT_HOUSE_CONFIG.statCorrelation,
  );

  const outOfBand =
    targetHitRate < DEFAULT_HOUSE_CONFIG.minWinProbability ||
    targetHitRate > DEFAULT_HOUSE_CONFIG.maxWinProbability;

  const suggestedPrizeCents =
    targetHitRate > 0
      ? Math.round((entryCents * (1 - marginBps / 10_000)) / DEFAULT_HOUSE_CONFIG.maxWinProbability)
      : prizeCents;

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  function updateObjective(index: number, patch: Partial<Objective>) {
    setObjectives((list) => list.map((o, i) => (i === index ? { ...o, ...patch } : o)));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setFieldErrors({});
    try {
      const result = await api.post<{ id: string; slug: string }>("/api/admin/challenges", {
        gameId: draft.gameId,
        title: draft.title,
        description: draft.description,
        format: draft.format,
        entryFeeCents: Math.round(Number.parseFloat(draft.entryFee || "0") * 100),
        prizeCents: Math.round(Number.parseFloat(draft.prize || "0") * 100),
        difficulty: Number.parseInt(draft.difficulty, 10),
        maxEntrants: Number.parseInt(draft.maxEntrants, 10),
        rakeBps: Number.parseInt(draft.rakeBps, 10),
        targetWinProbability: entryCents > 0 ? Number(targetHitRate.toFixed(4)) : undefined,
        houseMarginBps: marginBps,
        objectives,
        expiresAt: new Date(
          Date.now() + Number.parseInt(draft.durationHours, 10) * 3_600_000,
        ).toISOString(),
        ...(draft.format === "TOURNAMENT"
          ? {
              prizeStructure: [
                { place: 1, pct: 5000 },
                { place: 2, pct: 3000 },
                { place: 3, pct: 2000 },
              ],
            }
          : {}),
      });
      setCreated(result.slug);
      setDraft((d) => ({ ...d, title: "", description: "" }));
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) setFieldErrors(err.fieldErrors);
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  if (!open) {
    return (
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="font-bold text-white">New challenge</h3>
            <p className="mt-1 text-sm text-muted">
              Benchmark objectives resolve to a personal target per entrant at entry time.
            </p>
          </div>
          <Button onClick={() => setOpen(true)}>Create challenge</Button>
        </div>
        {created && (
          <Alert tone="volt" title="Challenge created" className="mt-4">
            Published as <span className="font-mono">{created}</span>. It&apos;s live in the
            marketplace now.
          </Alert>
        )}
      </Card>
    );
  }

  return (
    <Card className="p-5">
      <form onSubmit={submit} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Game"
            value={draft.gameId}
            onChange={(e) => set("gameId", e.target.value)}
            error={fieldErrors.gameId}
          >
            {games.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </Select>
          <Select
            label="Format"
            value={draft.format}
            onChange={(e) => set("format", e.target.value as Draft["format"])}
          >
            <option value="BENCHMARK">Benchmark (vs your own history)</option>
            <option value="HEAD_TO_HEAD">Head to head</option>
            <option value="TOURNAMENT">Tournament</option>
          </Select>
        </div>

        <Input
          label="Title"
          value={draft.title}
          onChange={(e) => set("title", e.target.value)}
          error={fieldErrors.title}
          placeholder="Outfrag Yourself: Ranked Edition"
        />

        <Textarea
          label="Description"
          rows={2}
          value={draft.description}
          onChange={(e) => set("description", e.target.value)}
          error={fieldErrors.description}
          placeholder="What the player needs to do, in their words."
        />

        <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <Input
            label="Entry fee"
            type="number"
            step="0.5"
            min="0"
            prefix="$"
            value={draft.entryFee}
            onChange={(e) => set("entryFee", e.target.value)}
            error={fieldErrors.entryFeeCents}
          />
          <Input
            label="Prize"
            type="number"
            step="1"
            min="0"
            prefix="$"
            value={draft.prize}
            onChange={(e) => set("prize", e.target.value)}
            error={fieldErrors.prizeCents}
          />
          <Select
            label="Difficulty"
            value={draft.difficulty}
            onChange={(e) => set("difficulty", e.target.value)}
          >
            {["1", "2", "3", "4", "5"].map((d) => (
              <option key={d} value={d}>
                {["", "Casual", "Steady", "Sharp", "Hard", "Brutal"][Number(d)]}
              </option>
            ))}
          </Select>
          <Input
            label="Max entrants"
            type="number"
            min="1"
            value={draft.maxEntrants}
            onChange={(e) => set("maxEntrants", e.target.value)}
          />
          <Input
            label="Open for"
            type="number"
            min="1"
            suffix="h"
            value={draft.durationHours}
            onChange={(e) => set("durationHours", e.target.value)}
          />
          <Input
            label="Rake"
            type="number"
            min="0"
            max="3000"
            suffix="bps"
            value={draft.rakeBps}
            onChange={(e) => set("rakeBps", e.target.value)}
            hint={`${Number(draft.rakeBps) / 100}%`}
          />
        </div>

        {/* ------------------------------------------------ House economics */}
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="label">House model</p>
              <p className="mt-1 text-sm text-muted text-pretty">
                Targets are solved to produce this hit rate against each entrant&apos;s own
                distribution. Price sets the odds — not the other way round.
              </p>
            </div>
            <Input
              className="max-w-28"
              label="Target margin"
              type="number"
              min="0"
              max="6000"
              suffix="bps"
              value={draft.targetMarginBps}
              onChange={(e) => set("targetMarginBps", e.target.value)}
              hint={`${(marginBps / 100).toFixed(0)}%`}
            />
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <EconTile
              label="Implied hit rate"
              value={pct(targetHitRate, 1)}
              tone={outOfBand ? "danger" : "volt"}
            />
            <EconTile
              label="Per objective"
              value={pct(perObjective, 1)}
              hint={objectives.length > 1 ? `${objectives.length} objectives` : undefined}
            />
            <EconTile
              label="Expected payout"
              value={formatMoney(BigInt(economics.expectedPayoutCents))}
              hint="per entry"
            />
            <EconTile
              label="Expected margin"
              value={formatMoney(BigInt(economics.expectedMarginCents))}
              tone={economics.expectedMarginCents > 0 ? "volt" : "danger"}
              hint={`${(economics.marginBps / 100).toFixed(1)}%`}
            />
          </div>

          {entryCents > 0 && !economics.viable && (
            <Alert tone="danger" title="This loses money in expectation" className="mt-3">
              At {pct(targetHitRate, 1)} you pay out more than you take in. Break-even prize at this
              entry fee is {formatMoney(BigInt(Math.floor(entryCents / Math.max(targetHitRate, 0.01))))}.
            </Alert>
          )}

          {entryCents > 0 && economics.viable && outOfBand && (
            <Alert tone="prize" title="Hit rate is outside the sane band" className="mt-3">
              {targetHitRate < DEFAULT_HOUSE_CONFIG.minWinProbability
                ? `A ${pct(targetHitRate, 1)} hit rate will feel unwinnable. Targets are floored at ${pct(DEFAULT_HOUSE_CONFIG.minWinProbability)}, so realised margin will come in below plan. Consider a prize near ${formatMoney(BigInt(suggestedPrizeCents))}.`
                : `A ${pct(targetHitRate, 1)} hit rate is above the ${pct(DEFAULT_HOUSE_CONFIG.maxWinProbability)} ceiling — targets will be capped and margin squeezed.`}
            </Alert>
          )}

          {entryCents === 0 && (
            <p className="mt-3 text-xs text-muted text-pretty">
              Free challenge: the prize is funded by the platform, so there is no margin to protect.
              Targets aim for a motivating {pct(0.35)} hit rate.
            </p>
          )}
        </div>

        <div>
          <div className="mb-3 flex items-center justify-between">
            <p className="label">Objectives</p>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setObjectives((o) => [...o, { ...EMPTY_OBJECTIVE }])}
              disabled={objectives.length >= 6}
            >
              Add objective
            </Button>
          </div>

          <div className="space-y-3">
            {objectives.map((objective, i) => (
              <div key={i} className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3">
                <div className="grid gap-3 sm:grid-cols-4">
                  <Select
                    label="Stat"
                    value={objective.stat}
                    onChange={(e) => updateObjective(i, { stat: e.target.value })}
                  >
                    {availableStats.map((s) => (
                      <option key={s} value={s}>
                        {statLabel(s)}
                      </option>
                    ))}
                    <option value="kd">K/D ratio</option>
                  </Select>
                  <Select
                    label="Comparison"
                    value={objective.op}
                    onChange={(e) => updateObjective(i, { op: e.target.value as Objective["op"] })}
                  >
                    <option value="gte">At least</option>
                    <option value="lte">At most</option>
                    <option value="gt">More than</option>
                    <option value="lt">Fewer than</option>
                  </Select>
                  <Select
                    label="Target type"
                    value={
                      objective.targetWinProbability !== undefined
                        ? "calibrated"
                        : objective.benchmarkMultiplier !== undefined
                          ? "benchmark"
                          : "absolute"
                    }
                    onChange={(e) =>
                      updateObjective(
                        i,
                        e.target.value === "calibrated"
                          ? { targetWinProbability: undefined, benchmarkMultiplier: undefined, value: undefined }
                          : e.target.value === "benchmark"
                            ? { benchmarkMultiplier: 1.15, value: undefined, targetWinProbability: undefined }
                            : { value: 10, benchmarkMultiplier: undefined, targetWinProbability: undefined },
                      )
                    }
                  >
                    <option value="calibrated">Priced by house model</option>
                    <option value="benchmark">Fixed multiplier</option>
                    <option value="absolute">Fixed number</option>
                  </Select>
                  {objective.benchmarkMultiplier === undefined && objective.value === undefined ? (
                    <div className="rounded-xl border border-volt-400/20 bg-volt-400/[0.05] px-3 py-2">
                      <p className="text-2xs uppercase tracking-wider text-muted">Solved target</p>
                      <p className="tnum mt-1 text-sm font-bold text-volt-300">
                        ~{pct(perObjective, 1)} per entrant
                      </p>
                    </div>
                  ) : objective.benchmarkMultiplier !== undefined ? (
                    <Input
                      label="Multiplier"
                      type="number"
                      step="0.05"
                      min="0.1"
                      max="5"
                      value={String(objective.benchmarkMultiplier)}
                      onChange={(e) =>
                        updateObjective(i, { benchmarkMultiplier: Number.parseFloat(e.target.value) })
                      }
                      hint={`${Math.round((objective.benchmarkMultiplier - 1) * 100)}% above average`}
                    />
                  ) : (
                    <Input
                      label="Value"
                      type="number"
                      step="0.1"
                      value={String(objective.value ?? 0)}
                      onChange={(e) => updateObjective(i, { value: Number.parseFloat(e.target.value) })}
                    />
                  )}
                </div>

                <div className="mt-3 flex items-center justify-between gap-3">
                  <Badge tone="muted">
                    {objective.benchmarkMultiplier === undefined && objective.value === undefined
                      ? `${statLabel(objective.stat)} target solved per player`
                      : describeObjective(objective)}
                  </Badge>
                  {objectives.length > 1 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setObjectives((list) => list.filter((_, j) => j !== i))}
                    >
                      Remove
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {error && (
          <Alert tone="danger" title="Couldn't create that">
            {error}
          </Alert>
        )}

        <div className="flex gap-3">
          <Button type="submit" loading={pending}>
            Publish challenge
          </Button>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

function EconTile({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "default" | "volt" | "danger";
}) {
  const colour = { default: "text-white", volt: "text-volt-300", danger: "text-danger-400" }[tone];
  return (
    <div className="rounded-lg bg-white/[0.03] p-3">
      <p className="text-2xs uppercase tracking-wider text-muted">{label}</p>
      <p className={`tnum mt-1 text-base font-bold ${colour}`}>{value}</p>
      {hint && <p className="text-2xs text-muted-soft">{hint}</p>}
    </div>
  );
}
