import type { Metadata } from "next";
import { requirePermission } from "@/lib/auth/session";
import {
  getEntrySeries,
  getGameBreakdown,
  getLtvByCohort,
  getOverview,
  getRetentionCohorts,
  getRevenueSeries,
  getSignupSeries,
  type Timeseries,
} from "@/lib/analytics/service";
import { formatMoney } from "@/lib/money";
import { cn, formatCompact, formatNumber, pct } from "@/lib/utils";
import { Card, SectionHeading, Stat, Table, Td, Th } from "@/components/ui";

export const metadata: Metadata = { title: "Analytics" };
export const dynamic = "force-dynamic";

export default async function AnalyticsPage() {
  await requirePermission("analytics.read");

  const [overview, signups, revenue, entries, retention, ltv, games] = await Promise.all([
    getOverview(),
    getSignupSeries(30),
    getRevenueSeries(30),
    getEntrySeries(30),
    getRetentionCohorts(6),
    getLtvByCohort(),
    getGameBreakdown(),
  ]);

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        title="Analytics"
        description="Acquisition, conversion, retention and unit economics. Revenue means rake — prize money is pass-through, not income."
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Total players"
          value={formatNumber(overview.signups.total)}
          trend={overview.signups.trend}
          sub={`${overview.signups.last30} in 30 days`}
        />
        <Stat label="MAU" value={formatCompact(overview.activeUsers.mau)} sub="entered a challenge" />
        <Stat
          label="Platform revenue"
          value={formatMoney(BigInt(overview.money.rakeCents))}
          sub="lifetime rake"
          tone="prize"
        />
        <Stat
          label="Deposit conversion"
          value={pct(overview.funnel[2]?.rate ?? 0)}
          sub="signup → funded wallet"
        />
      </div>

      <section className="grid gap-6 lg:grid-cols-3">
        <SeriesCard title="Signups" series={signups} tone="volt" />
        <SeriesCard title="Challenge entries" series={entries} tone="surge" />
        <SeriesCard title="Platform revenue" series={revenue} tone="prize" money />
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="text-base font-bold text-white">Conversion funnel</h2>
          <div className="mt-5 space-y-3">
            {overview.funnel.map((stage, i) => {
              const prev = overview.funnel[i - 1];
              const stepRate = prev && prev.count > 0 ? stage.count / prev.count : 1;
              return (
                <div key={stage.stage}>
                  <div className="mb-1.5 flex justify-between text-sm">
                    <span className="text-white/80">{stage.stage}</span>
                    <span className="tnum text-muted">
                      {formatNumber(stage.count)}
                      {i > 0 && (
                        <span
                          className={cn(
                            "ml-2 font-semibold",
                            stepRate >= 0.5 ? "text-volt-300" : "text-prize-400",
                          )}
                        >
                          {pct(stepRate)}
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-white/[0.06]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-volt-500 to-volt-300"
                      style={{ width: `${Math.max(stage.rate * 100, 1.5)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="text-base font-bold text-white">By game</h2>
          <div className="mt-4 space-y-3">
            {games.map((game) => {
              const max = Math.max(...games.map((g) => g.entries), 1);
              return (
                <div key={game.id}>
                  <div className="mb-1.5 flex justify-between text-sm">
                    <span className="flex items-center gap-2 text-white/80">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: game.accentHex }}
                      />
                      {game.name}
                    </span>
                    <span className="tnum text-muted">
                      {formatNumber(game.entries)} entries · {formatNumber(game.linkedAccounts)}{" "}
                      linked
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-white/[0.06]">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.max((game.entries / max) * 100, 1.5)}%`,
                        backgroundColor: game.accentHex,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </section>

      <section>
        <h2 className="mb-4 text-lg font-bold text-white">Retention cohorts</h2>
        <Card>
          <Table>
            <thead>
              <tr>
                <Th>Signup week</Th>
                <Th className="text-right">Size</Th>
                {[0, 1, 2, 3, 4, 5].map((w) => (
                  <Th key={w} className="text-right">
                    W{w}
                  </Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {retention.length === 0 ? (
                <tr>
                  <Td colSpan={8} className="text-center text-muted">
                    Not enough history yet.
                  </Td>
                </tr>
              ) : (
                retention.map((cohort) => (
                  <tr key={cohort.cohort}>
                    <Td className="font-medium text-white">{cohort.cohort}</Td>
                    <Td className="tnum text-right text-muted">{cohort.size}</Td>
                    {[0, 1, 2, 3, 4, 5].map((w) => {
                      const value = cohort.weeks[w];
                      return (
                        <Td key={w} className="tnum text-right">
                          {value === undefined ? (
                            <span className="text-muted-soft">—</span>
                          ) : (
                            <span
                              className="rounded px-1.5 py-0.5 font-semibold"
                              style={{
                                backgroundColor: `rgba(138,255,60,${Math.min(value, 1) * 0.25})`,
                                color: value > 0.4 ? "#A9FF52" : "#8B95A8",
                              }}
                            >
                              {pct(value)}
                            </span>
                          )}
                        </Td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </Table>
        </Card>
      </section>

      <section>
        <h2 className="mb-4 text-lg font-bold text-white">Cohort economics</h2>
        <Card>
          <Table>
            <thead>
              <tr>
                <Th>Cohort</Th>
                <Th className="text-right">Players</Th>
                <Th className="text-right">Deposits</Th>
                <Th className="text-right">ARPU</Th>
                <Th className="text-right">Revenue</Th>
                <Th className="text-right">LTV</Th>
              </tr>
            </thead>
            <tbody>
              {ltv.length === 0 ? (
                <tr>
                  <Td colSpan={6} className="text-center text-muted">
                    No cohort data yet.
                  </Td>
                </tr>
              ) : (
                ltv.map((row) => (
                  <tr key={row.cohort}>
                    <Td className="font-medium text-white">{row.cohort}</Td>
                    <Td className="tnum text-right">{formatNumber(row.players)}</Td>
                    <Td className="tnum text-right">{formatMoney(BigInt(row.depositsCents))}</Td>
                    <Td className="tnum text-right text-muted">
                      {formatMoney(BigInt(row.arpuCents))}
                    </Td>
                    <Td className="tnum text-right text-prize-400">
                      {formatMoney(BigInt(row.revenueCents))}
                    </Td>
                    <Td className="tnum text-right font-bold text-volt-300">
                      {formatMoney(BigInt(row.ltvCents))}
                    </Td>
                  </tr>
                ))
              )}
            </tbody>
          </Table>
          <p className="border-t border-white/[0.06] p-4 text-xs text-muted text-pretty">
            LTV is realised platform revenue per player in that signup cohort — rake collected on
            settled entries. It is a floor, not a projection.
          </p>
        </Card>
      </section>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Fraud rate" value={pct(overview.risk.fraudRate, 1)} sub="flagged accounts" />
        <Stat label="Open risk cases" value={overview.risk.openFlags} />
        <Stat label="Support tickets open" value={overview.support.open} />
        <Stat
          label="Avg first response"
          value={`${overview.support.avgFirstResponseHours}h`}
          sub={`${overview.support.resolved7d} resolved in 7d`}
        />
      </section>
    </div>
  );
}

/** Compact inline sparkline — no chart library, no client JS. */
function SeriesCard({
  title,
  series,
  tone,
  money,
}: {
  title: string;
  series: Timeseries;
  tone: "volt" | "surge" | "prize";
  money?: boolean;
}) {
  const max = Math.max(...series.map((p) => p.value), 1);
  const total = series.reduce((a, p) => a + p.value, 0);
  const colour = { volt: "#8AFF3C", surge: "#1FA9F5", prize: "#F2A413" }[tone];

  const points = series
    .map((p, i) => {
      const x = (i / Math.max(series.length - 1, 1)) * 100;
      const y = 40 - (p.value / max) * 36;
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");

  return (
    <Card className="p-5">
      <p className="label">{title}</p>
      <p className="tnum mt-2 text-2xl font-bold text-white">
        {money ? formatMoney(BigInt(total)) : formatNumber(total)}
      </p>
      <p className="text-xs text-muted">last 30 days</p>

      <svg viewBox="0 0 100 44" className="mt-4 h-16 w-full" preserveAspectRatio="none" aria-hidden>
        <polyline
          points={points}
          fill="none"
          stroke={colour}
          strokeWidth="1.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
        <polyline
          points={`0,44 ${points} 100,44`}
          fill={colour}
          fillOpacity="0.12"
          stroke="none"
        />
      </svg>
    </Card>
  );
}
