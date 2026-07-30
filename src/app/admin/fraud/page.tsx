import type { Metadata } from "next";
import Link from "next/link";
import { requirePermission } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { prisma } from "@/lib/db";
import { formatRelative, titleCase } from "@/lib/utils";
import {
  Badge,
  Card,
  EmptyState,
  SectionHeading,
  Stat,
  StatusBadge,
  Table,
  Td,
  Th,
} from "@/components/ui";
import { FraudAction } from "@/components/admin/review-action";

export const metadata: Metadata = { title: "Risk & fraud" };
export const dynamic = "force-dynamic";

const SEVERITY_TONE = {
  CRITICAL: "danger",
  HIGH: "danger",
  MEDIUM: "prize",
  LOW: "muted",
} as const;

export default async function FraudPage() {
  const actor = await requirePermission("fraud.read");
  const canResolve = can(actor.role, "fraud.resolve");

  const [open, resolved, counts, topRisk] = await Promise.all([
    prisma.fraudFlag.findMany({
      where: { status: { in: ["OPEN", "INVESTIGATING"] } },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            status: true,
            createdAt: true,
            profile: { select: { displayName: true } },
            riskProfile: { select: { score: true, level: true } },
            _count: { select: { entries: true, devices: true } },
          },
        },
      },
      orderBy: [{ severity: "desc" }, { createdAt: "asc" }],
    }),
    prisma.fraudFlag.findMany({
      where: { status: { in: ["CONFIRMED", "DISMISSED"] } },
      include: { user: { select: { email: true, profile: { select: { displayName: true } } } } },
      orderBy: { resolvedAt: "desc" },
      take: 20,
    }),
    prisma.fraudFlag.groupBy({ by: ["type"], _count: true, where: { status: { in: ["OPEN", "INVESTIGATING"] } } }),
    prisma.riskProfile.findMany({
      where: { score: { gte: 40 } },
      include: { user: { select: { email: true, status: true, profile: { select: { displayName: true } } } } },
      orderBy: { score: "desc" },
      take: 10,
    }),
  ]);

  const critical = open.filter((f) => f.severity === "CRITICAL" || f.severity === "HIGH").length;

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        eyebrow={`${open.length} open · ${critical} high severity`}
        title="Risk & fraud"
        description="The engine scores signals and opens cases. It never blocks a payout by itself — that decision is yours, and it's audited."
      />

      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Open cases" value={open.length} tone={open.length > 5 ? "danger" : "default"} />
        <Stat label="High severity" value={critical} tone={critical > 0 ? "danger" : "default"} />
        <Stat label="Confirmed" value={resolved.filter((r) => r.status === "CONFIRMED").length} />
        <Stat label="Dismissed" value={resolved.filter((r) => r.status === "DISMISSED").length} />
      </div>

      {counts.length > 0 && (
        <Card className="p-5">
          <p className="label mb-3">Open by signal type</p>
          <div className="flex flex-wrap gap-2">
            {counts.map((c) => (
              <span
                key={c.type}
                className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-sm text-white/80"
              >
                {titleCase(c.type)}{" "}
                <span className="tnum ml-1 font-bold text-white">{c._count}</span>
              </span>
            ))}
          </div>
        </Card>
      )}

      <section>
        <h2 className="mb-4 text-lg font-bold text-white">Open cases</h2>
        {open.length === 0 ? (
          <Card>
            <EmptyState title="No open cases" description="Nothing currently needs a decision." />
          </Card>
        ) : (
          <div className="space-y-4">
            {open.map((flag) => (
              <Card key={flag.id} className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={SEVERITY_TONE[flag.severity]}>{flag.severity}</Badge>
                      <Badge tone="muted">{titleCase(flag.type)}</Badge>
                      <StatusBadge status={flag.status} />
                    </div>
                    <h3 className="mt-2 font-bold text-white">{flag.title}</h3>
                    <p className="mt-1.5 max-w-2xl text-sm text-muted text-pretty">{flag.detail}</p>
                  </div>
                  <div className="text-right">
                    <p className="tnum text-2xl font-bold text-danger-400">{flag.score}</p>
                    <p className="text-2xs uppercase tracking-wider text-muted">signal score</p>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 border-y border-white/[0.06] py-3 text-sm">
                  <Link
                    href={`/admin/users?q=${encodeURIComponent(flag.user.email)}`}
                    className="font-medium text-white hover:underline"
                  >
                    {flag.user.profile?.displayName ?? flag.user.email}
                  </Link>
                  <StatusBadge status={flag.user.status} />
                  <span className="text-muted">
                    Risk profile{" "}
                    <span className="tnum font-bold text-white">
                      {flag.user.riskProfile?.score ?? "—"}/100
                    </span>
                  </span>
                  <span className="text-muted">{flag.user._count.entries} entries</span>
                  <span className="text-muted">{flag.user._count.devices} devices</span>
                  <span className="text-muted-soft">{formatRelative(flag.createdAt)}</span>
                </div>

                {flag.evidence && Object.keys(flag.evidence as object).length > 0 && (
                  <div className="mt-4">
                    <p className="label mb-2">Evidence</p>
                    <div className="flex flex-wrap gap-2">
                      {Object.entries(flag.evidence as Record<string, unknown>).map(([k, v]) => (
                        <span
                          key={k}
                          className="tnum rounded-lg bg-white/[0.04] px-2.5 py-1 font-mono text-xs text-white/70"
                        >
                          {k}: {String(v)}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {canResolve && (
                  <div className="mt-5">
                    <FraudAction flagId={flag.id} />
                  </div>
                )}
              </Card>
            ))}
          </div>
        )}
      </section>

      {topRisk.length > 0 && (
        <section>
          <h2 className="mb-4 text-lg font-bold text-white">Highest-risk accounts</h2>
          <Card>
            <Table>
              <thead>
                <tr>
                  <Th>Player</Th>
                  <Th className="text-right">Score</Th>
                  <Th>Level</Th>
                  <Th>Account</Th>
                  <Th className="hidden sm:table-cell">Last evaluated</Th>
                </tr>
              </thead>
              <tbody>
                {topRisk.map((profile) => (
                  <tr key={profile.id}>
                    <Td className="font-medium text-white">
                      {profile.user.profile?.displayName ?? profile.user.email}
                    </Td>
                    <Td className="tnum text-right font-bold">{profile.score}</Td>
                    <Td>
                      <Badge tone={SEVERITY_TONE[profile.level]}>{profile.level}</Badge>
                    </Td>
                    <Td>
                      <StatusBadge status={profile.user.status} />
                    </Td>
                    <Td className="hidden text-muted sm:table-cell">
                      {formatRelative(profile.lastEvaluatedAt)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        </section>
      )}

      <section>
        <h2 className="mb-4 text-lg font-bold text-white">Recently resolved</h2>
        <Card>
          {resolved.length === 0 ? (
            <EmptyState title="Nothing resolved yet" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Player</Th>
                  <Th>Signal</Th>
                  <Th>Outcome</Th>
                  <Th className="hidden md:table-cell">Resolution</Th>
                </tr>
              </thead>
              <tbody>
                {resolved.map((flag) => (
                  <tr key={flag.id}>
                    <Td className="font-medium text-white">
                      {flag.user.profile?.displayName ?? flag.user.email}
                    </Td>
                    <Td className="text-muted">{titleCase(flag.type)}</Td>
                    <Td>
                      <StatusBadge status={flag.status} />
                    </Td>
                    <Td className="hidden max-w-md truncate text-muted md:table-cell">
                      {flag.resolution ?? "—"}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </section>
    </div>
  );
}
