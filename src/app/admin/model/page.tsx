import type { Metadata } from "next";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import {
  getCalibrationReport,
  getChallengeCalibration,
  getOpenExposure,
} from "@/lib/skill/calibration";
import { DEFAULT_HOUSE_CONFIG } from "@/lib/skill/house";
import { formatMoney } from "@/lib/money";
import { cn, formatNumber, pct } from "@/lib/utils";
import {
  Alert,
  Badge,
  Card,
  DetailRow,
  EmptyState,
  SectionHeading,
  Stat,
  Table,
  Td,
  Th,
} from "@/components/ui";

export const metadata: Metadata = { title: "House model" };
export const dynamic = "force-dynamic";

const VERDICT_COPY = {
  well_calibrated: {
    tone: "volt" as const,
    title: "Model is well calibrated",
    body: "Realised hit rate is tracking the quoted probabilities within sampling noise. Pricing can be trusted.",
  },
  too_generous: {
    tone: "danger" as const,
    title: "Model is under-pricing",
    body: "Players are winning more often than quoted, so realised margin is below plan. Raise the target margin or tighten the distribution fit before increasing volume.",
  },
  too_harsh: {
    tone: "prize" as const,
    title: "Model is over-pricing",
    body: "Players are winning less often than quoted. Margin is above plan, but targets that feel unwinnable cost retention — loosen them.",
  },
  insufficient_data: {
    tone: "neutral" as const,
    title: "Not enough settled entries",
    body: "Calibration needs at least 10 settled, priced entries before it says anything meaningful.",
  },
};

export default async function ModelPage() {
  await requirePermission("analytics.read");

  const [report, exposure, perChallenge, games] = await Promise.all([
    getCalibrationReport(),
    getOpenExposure(),
    getChallengeCalibration(20),
    prisma.game.findMany({
      where: { isActive: true },
      select: { id: true, name: true, accentHex: true, statPriorsAt: true, houseConfig: true },
      orderBy: { sortOrder: "asc" },
    }),
  ]);

  const verdict = VERDICT_COPY[report.verdict];

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        eyebrow="Pricing engine"
        title="House model"
        description="Every benchmark entry is a bet against the player's own distribution. This is where we check the model is telling the truth."
      />

      <Alert tone={verdict.tone} title={verdict.title}>
        {verdict.body}
        {report.entries >= 10 && (
          <span className="mt-2 block">
            Quoted {pct(report.meanPredicted)} across {formatNumber(report.entries)} settled entries;
            realised {pct(report.meanActual)}.
          </span>
        )}
      </Alert>

      {/* ------------------------------------------------ Open exposure */}
      <section>
        <h2 className="mb-4 text-lg font-bold text-white">Open exposure</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label="Entries live"
            value={formatNumber(exposure.entries)}
            sub={`${formatMoney(BigInt(exposure.totalEntryCents))} taken`}
          />
          <Stat
            label="Max liability"
            value={formatMoney(BigInt(exposure.maxLiabilityCents))}
            sub="if every open entry won"
            tone="danger"
          />
          <Stat
            label="Expected payout"
            value={formatMoney(BigInt(exposure.expectedPayoutCents))}
            sub={`± ${formatMoney(BigInt(exposure.payoutStdDevCents))} (1σ)`}
          />
          <Stat
            label="Expected margin"
            value={formatMoney(BigInt(exposure.expectedMarginCents))}
            sub={`${(exposure.marginBps / 100).toFixed(1)}% of entries`}
            tone={exposure.expectedMarginCents >= 0 ? "volt" : "danger"}
          />
        </div>
        <Card className="mt-3 p-4">
          <p className="text-xs text-muted text-pretty">
            A bad run is normal and bounded: at the 95th percentile of unlucky settlement this book
            pays out {formatMoney(BigInt(exposure.payoutP95Cents))} against{" "}
            {formatMoney(BigInt(exposure.totalEntryCents))} taken. Max liability is the number to
            hold reserves against; expected payout is the number to plan margin against.
          </p>
        </Card>
      </section>

      {/* --------------------------------------------------- Calibration */}
      <section>
        <h2 className="mb-4 text-lg font-bold text-white">Calibration</h2>
        <div className="grid gap-3 sm:grid-cols-4">
          <Stat
            label="Brier score"
            value={report.brierScore.toFixed(3)}
            sub="lower is better"
            tone={report.brierScore < 0.2 ? "volt" : report.brierScore < 0.25 ? "default" : "danger"}
          />
          <Stat
            label="Skill vs base rate"
            value={report.skillScore > 0 ? `+${pct(report.skillScore, 1)}` : pct(report.skillScore, 1)}
            sub="positive beats a flat guess"
            tone={report.skillScore > 0 ? "volt" : "danger"}
          />
          <Stat
            label="Expected margin"
            value={formatMoney(BigInt(report.expectedMarginCents))}
            sub="what the model predicted"
          />
          <Stat
            label="Realised margin"
            value={formatMoney(BigInt(report.actualMarginCents))}
            sub={`${report.marginVarianceBps >= 0 ? "+" : ""}${(report.marginVarianceBps / 100).toFixed(1)}% vs plan`}
            tone={report.actualMarginCents >= report.expectedMarginCents ? "volt" : "danger"}
          />
        </div>

        <Card className="mt-4">
          {report.buckets.length === 0 ? (
            <EmptyState
              title="No calibration data yet"
              description="Settle some priced entries and the reliability curve appears here."
            />
          ) : (
            <>
              <div className="border-b border-white/[0.06] p-5">
                <h3 className="text-base font-bold text-white">Reliability curve</h3>
                <p className="mt-1 text-sm text-muted text-pretty">
                  Each band compares what we quoted against what actually happened. A well-behaved
                  model keeps the error column near zero.
                </p>
              </div>
              <Table>
                <thead>
                  <tr>
                    <Th>Quoted band</Th>
                    <Th className="text-right">Entries</Th>
                    <Th className="text-right">Predicted</Th>
                    <Th className="text-right">Realised</Th>
                    <Th className="text-right">Error</Th>
                    <Th className="hidden sm:table-cell">Fit</Th>
                  </tr>
                </thead>
                <tbody>
                  {report.buckets.map((bucket) => (
                    <tr key={bucket.from}>
                      <Td className="font-medium text-white">
                        {pct(bucket.from)}–{pct(bucket.to)}
                      </Td>
                      <Td className="tnum text-right">{bucket.entries}</Td>
                      <Td className="tnum text-right text-muted">{pct(bucket.predicted, 1)}</Td>
                      <Td className="tnum text-right font-bold text-white">
                        {pct(bucket.actual, 1)}
                      </Td>
                      <Td
                        className={cn(
                          "tnum text-right font-semibold",
                          Math.abs(bucket.error) < 0.05
                            ? "text-muted"
                            : bucket.error > 0
                              ? "text-danger-400"
                              : "text-prize-400",
                        )}
                      >
                        {bucket.error > 0 ? "+" : ""}
                        {pct(bucket.error, 1)}
                      </Td>
                      <Td className="hidden sm:table-cell">
                        <ErrorBar error={bucket.error} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </>
          )}
        </Card>
      </section>

      {/* ------------------------------------------------- Per challenge */}
      <section>
        <h2 className="mb-4 text-lg font-bold text-white">By challenge</h2>
        <Card>
          {perChallenge.length === 0 ? (
            <EmptyState
              title="No settled challenges yet"
              description="Per-challenge accuracy appears once challenges settle."
            />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Challenge</Th>
                  <Th className="text-right">Entries</Th>
                  <Th className="text-right">Quoted</Th>
                  <Th className="text-right">Realised</Th>
                  <Th className="text-right">Margin</Th>
                </tr>
              </thead>
              <tbody>
                {perChallenge.map((row) => (
                  <tr key={row.id}>
                    <Td>
                      <div className="flex items-center gap-2.5">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: row.accentHex }}
                        />
                        <div className="min-w-0">
                          <p className="truncate font-medium text-white">{row.title}</p>
                          <p className="text-xs text-muted">{row.game}</p>
                        </div>
                      </div>
                    </Td>
                    <Td className="tnum text-right">{row.entries}</Td>
                    <Td className="tnum text-right text-muted">{pct(row.predicted, 1)}</Td>
                    <Td className="tnum text-right font-bold text-white">{pct(row.actual, 1)}</Td>
                    <Td
                      className={cn(
                        "tnum text-right font-bold",
                        row.marginCents >= 0 ? "text-volt-300" : "text-danger-400",
                      )}
                    >
                      {formatMoney(BigInt(row.marginCents))}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </section>

      {/* ----------------------------------------------------- Config */}
      <section>
        <h2 className="mb-4 text-lg font-bold text-white">Model configuration</h2>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="p-5">
            <p className="label mb-3">Platform defaults</p>
            <div className="space-y-1">
              <DetailRow label="Target margin">
                {(DEFAULT_HOUSE_CONFIG.targetMarginBps / 100).toFixed(0)}%
              </DetailRow>
              <DetailRow label="Hit-rate band">
                {pct(DEFAULT_HOUSE_CONFIG.minWinProbability)} –{" "}
                {pct(DEFAULT_HOUSE_CONFIG.maxWinProbability)}
              </DetailRow>
              <DetailRow label="Stat correlation">
                {DEFAULT_HOUSE_CONFIG.statCorrelation.toFixed(2)}
              </DetailRow>
              <DetailRow label="Prior strength">
                {DEFAULT_HOUSE_CONFIG.priorStrength} matches
              </DetailRow>
              <DetailRow label="Min history for paid">
                {DEFAULT_HOUSE_CONFIG.minSamplesForPaidTarget} matches
              </DetailRow>
              <DetailRow label="Confidence damping">
                {DEFAULT_HOUSE_CONFIG.confidenceDamping.toFixed(2)}
              </DetailRow>
            </div>
            <p className="mt-4 rounded-lg bg-white/[0.03] p-3 text-xs text-muted text-pretty">
              Any of these can be overridden per title via <code>Game.houseConfig</code>, so a
              high-variance battle royale can carry a wider band than a tactical shooter.
            </p>
          </Card>

          <Card className="p-5">
            <p className="label mb-3">Population priors</p>
            <div className="space-y-2">
              {games.map((game) => {
                const overridden = Object.keys((game.houseConfig ?? {}) as object).length > 0;
                return (
                  <div key={game.id} className="flex items-center justify-between gap-3 text-sm">
                    <span className="flex items-center gap-2 text-white/80">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: game.accentHex }}
                      />
                      {game.name}
                    </span>
                    <span className="flex items-center gap-2">
                      {overridden && <Badge tone="surge">custom config</Badge>}
                      <span className="text-xs text-muted">
                        {game.statPriorsAt
                          ? `refreshed ${game.statPriorsAt.toLocaleDateString("en-US")}`
                          : "computed on demand"}
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
            <p className="mt-4 rounded-lg bg-white/[0.03] p-3 text-xs text-muted text-pretty">
              Priors shrink low-sample players toward the population mean for their title. Without
              them, a player with three imported matches would get a target built from noise.
            </p>
          </Card>
        </div>
      </section>
    </div>
  );
}

/** Signed bar centred on zero — reads faster than a number in a scan. */
function ErrorBar({ error }: { error: number }) {
  const magnitude = Math.min(Math.abs(error) / 0.25, 1) * 50;
  const positive = error > 0;
  return (
    <div className="relative h-2 w-28 rounded-full bg-white/[0.06]">
      <div className="absolute left-1/2 top-0 h-full w-px bg-white/20" />
      <div
        className={cn(
          "absolute top-0 h-full rounded-full",
          positive ? "bg-danger-500/70" : "bg-prize-500/70",
        )}
        style={{
          width: `${magnitude}%`,
          left: positive ? "50%" : `${50 - magnitude}%`,
        }}
      />
    </div>
  );
}
