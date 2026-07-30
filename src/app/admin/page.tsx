import type { Metadata } from "next";
import Link from "next/link";
import { requireStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { prisma } from "@/lib/db";
import { getOverview } from "@/lib/analytics/service";
import { findImbalancedTransactions } from "@/lib/wallet/ledger";
import { formatMoney } from "@/lib/money";
import { formatCompact, formatNumber, formatRelative, pct } from "@/lib/utils";
import { Alert, Badge, Card, SectionHeading, Stat } from "@/components/ui";

export const metadata: Metadata = { title: "Admin overview" };
export const dynamic = "force-dynamic";

export default async function AdminOverviewPage() {
  const user = await requireStaff();

  const [overview, imbalanced, recentAudit, slaBreaches] = await Promise.all([
    getOverview(),
    findImbalancedTransactions(undefined, 5),
    can(user.role, "audit.read")
      ? prisma.auditLog.findMany({
          include: { actor: { select: { email: true, profile: { select: { displayName: true } } } } },
          orderBy: { createdAt: "desc" },
          take: 12,
        })
      : Promise.resolve([]),
    prisma.verificationCase.count({
      where: { status: "MANUAL_REVIEW", slaDueAt: { lt: new Date() } },
    }),
  ]);

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        eyebrow="Control tower"
        title="Overview"
        description="Live operational state. Anything that needs a human is surfaced here first."
      />

      {/* Ledger integrity is a P0 signal — it goes above everything else. */}
      {imbalanced.length > 0 && (
        <Alert tone="danger" title="Ledger imbalance detected">
          {imbalanced.length} transaction{imbalanced.length === 1 ? "" : "s"} do not sum to zero.
          This should be impossible — escalate immediately. IDs:{" "}
          <span className="font-mono">{imbalanced.map((t) => t.id).join(", ")}</span>
        </Alert>
      )}

      {slaBreaches > 0 && (
        <Alert
          tone="prize"
          title={`${slaBreaches} verification${slaBreaches === 1 ? "" : "s"} past SLA`}
          action={
            <Link
              href="/admin/verifications"
              className="rounded-lg bg-prize-500 px-3 py-1.5 text-sm font-semibold text-ink-950"
            >
              Review
            </Link>
          }
        >
          Players are waiting past the 24-hour review commitment.
        </Alert>
      )}

      {/* --------------------------------------------------------- Queues */}
      <section>
        <h2 className="mb-4 text-lg font-bold text-white">Queues</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <QueueCard
            href="/admin/verifications"
            label="Verifications"
            value={overview.risk.pendingReviews}
            tone={overview.risk.pendingReviews > 10 ? "prize" : "default"}
            sub="awaiting manual review"
          />
          <QueueCard
            href="/admin/payouts"
            label="Payouts"
            value={await prisma.withdrawalRequest.count({
              where: { status: { in: ["REQUESTED", "COMPLIANCE_HOLD"] } },
            })}
            tone="default"
            sub="pending approval"
          />
          <QueueCard
            href="/admin/fraud"
            label="Risk cases"
            value={overview.risk.openFlags}
            tone={overview.risk.openFlags > 5 ? "danger" : "default"}
            sub="open or investigating"
          />
          <QueueCard
            href="/admin/support"
            label="Support"
            value={overview.support.open}
            tone="default"
            sub={`${overview.support.avgFirstResponseHours}h avg first response`}
          />
        </div>
      </section>

      {/* ---------------------------------------------------------- Money */}
      <section>
        <h2 className="mb-4 text-lg font-bold text-white">Money</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label="Deposits"
            value={formatMoney(BigInt(overview.money.depositsCents))}
            sub="lifetime"
          />
          <Stat
            label="Prizes paid"
            value={formatMoney(BigInt(overview.money.prizePaidCents))}
            sub="lifetime"
            tone="volt"
          />
          <Stat
            label="Platform revenue"
            value={formatMoney(BigInt(overview.money.rakeCents))}
            sub="rake collected"
            tone="prize"
          />
          <Stat
            label="Withdrawals"
            value={formatMoney(BigInt(overview.money.withdrawalsCents))}
            sub="paid out"
          />
        </div>
      </section>

      {/* -------------------------------------------------------- Players */}
      <section>
        <h2 className="mb-4 text-lg font-bold text-white">Players</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label="Total players"
            value={formatNumber(overview.signups.total)}
            trend={overview.signups.trend}
            sub={`${overview.signups.last7} in last 7 days`}
          />
          <Stat label="DAU" value={formatCompact(overview.activeUsers.dau)} sub="entered a challenge" />
          <Stat
            label="Stickiness"
            value={pct(overview.activeUsers.stickiness)}
            sub="DAU / MAU"
          />
          <Stat
            label="Fraud rate"
            value={pct(overview.risk.fraudRate, 1)}
            sub={`${overview.risk.confirmedFlags} confirmed`}
            tone={overview.risk.fraudRate > 0.05 ? "danger" : "default"}
          />
        </div>
      </section>

      {/* --------------------------------------------------------- Funnel */}
      <section className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="text-base font-bold text-white">Conversion funnel</h2>
          <div className="mt-5 space-y-3">
            {overview.funnel.map((stage) => (
              <div key={stage.stage}>
                <div className="mb-1.5 flex justify-between text-sm">
                  <span className="text-white/80">{stage.stage}</span>
                  <span className="tnum text-muted">
                    {formatNumber(stage.count)} · {pct(stage.rate)}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-white/[0.06]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-volt-500 to-volt-300"
                    style={{ width: `${Math.max(stage.rate * 100, 1.5)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="text-base font-bold text-white">Challenge health</h2>
          <div className="mt-5 grid grid-cols-2 gap-3">
            <MetricTile label="Open" value={formatNumber(overview.challenges.open)} />
            <MetricTile label="Settled" value={formatNumber(overview.challenges.settled)} />
            <MetricTile
              label="Completion rate"
              value={pct(overview.challenges.completionRate)}
              hint="settled vs cancelled"
            />
            <MetricTile
              label="Win rate"
              value={pct(overview.challenges.winRate)}
              hint="entries that paid out"
            />
          </div>
          <p className="mt-4 rounded-lg bg-white/[0.03] p-3 text-xs text-muted text-pretty">
            A win rate drifting far above the difficulty mix implies benchmark targets are set too
            soft — check the rating config for the affected titles.
          </p>
        </Card>
      </section>

      {/* ----------------------------------------------------- Audit trail */}
      {recentAudit.length > 0 && (
        <section>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-bold text-white">Recent staff actions</h2>
            <Link href="/admin/audit" className="text-sm text-surge-400 hover:underline">
              Full audit log →
            </Link>
          </div>
          <Card className="divide-y divide-white/[0.04]">
            {recentAudit.map((entry) => (
              <div key={entry.id} className="flex items-start gap-4 p-4">
                <Badge tone="muted" className="shrink-0">
                  {entry.action}
                </Badge>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-white/85 text-pretty">{entry.summary}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    {entry.actor?.profile?.displayName ?? entry.actor?.email ?? "system"} ·{" "}
                    {formatRelative(entry.createdAt)}
                    {entry.reason && <span className="ml-2 italic">&ldquo;{entry.reason}&rdquo;</span>}
                  </p>
                </div>
              </div>
            ))}
          </Card>
        </section>
      )}
    </div>
  );
}

function QueueCard({
  href,
  label,
  value,
  sub,
  tone,
}: {
  href: string;
  label: string;
  value: number;
  sub: string;
  tone: "default" | "prize" | "danger";
}) {
  const colour = {
    default: "text-white",
    prize: "text-prize-400",
    danger: "text-danger-400",
  }[tone];

  return (
    <Link
      href={href}
      className="surface p-4 transition-all hover:-translate-y-0.5 hover:border-white/15"
    >
      <p className="label">{label}</p>
      <p className={`tnum mt-2 text-3xl font-bold ${colour}`}>{value}</p>
      <p className="mt-1 text-xs text-muted">{sub}</p>
    </Link>
  );
}

function MetricTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl bg-white/[0.03] p-3">
      <p className="text-2xs uppercase tracking-wider text-muted">{label}</p>
      <p className="tnum mt-1 text-xl font-bold text-white">{value}</p>
      {hint && <p className="text-2xs text-muted-soft">{hint}</p>}
    </div>
  );
}
