import type { Metadata } from "next";
import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { formatDate, cn } from "@/lib/utils";
import { Badge, Card, EmptyState, SectionHeading, Table, Td, Th } from "@/components/ui";

export const metadata: Metadata = { title: "Audit log" };
export const dynamic = "force-dynamic";

/** Actions that move money or change access get visual weight. */
const HIGH_IMPACT = /^(wallet\.|withdrawal\.|user\.status_change|challenge\.(cancel|settle)|fraud\.confirmed|settings\.)/;

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ action?: string; entity?: string }>;
}) {
  await requirePermission("audit.read");
  const params = await searchParams;

  const where: Prisma.AuditLogWhereInput = {
    ...(params.action ? { action: { startsWith: params.action } } : {}),
    ...(params.entity ? { entityType: params.entity } : {}),
  };

  const [entries, actionGroups] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      include: { actor: { select: { email: true, profile: { select: { displayName: true } } } } },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    prisma.auditLog.groupBy({ by: ["entityType"], _count: true, orderBy: { _count: { entityType: "desc" } } }),
  ]);

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        title="Audit log"
        description="Append-only. Every staff action that changes a status, a balance, a verification outcome or a payout is recorded here with its reason."
      />

      <div className="flex flex-wrap gap-2">
        <Link
          href="/admin/audit"
          className={cn(
            "rounded-full border px-3 py-1.5 text-sm font-medium transition-colors",
            !params.entity
              ? "border-surge-500/40 bg-surge-500/10 text-surge-400"
              : "border-white/[0.08] bg-white/[0.02] text-white/60 hover:text-white",
          )}
        >
          All
        </Link>
        {actionGroups.map((group) => (
          <Link
            key={group.entityType}
            href={`/admin/audit?entity=${group.entityType}`}
            className={cn(
              "rounded-full border px-3 py-1.5 text-sm font-medium transition-colors",
              params.entity === group.entityType
                ? "border-surge-500/40 bg-surge-500/10 text-surge-400"
                : "border-white/[0.08] bg-white/[0.02] text-white/60 hover:text-white",
            )}
          >
            {group.entityType} <span className="tnum ml-1 text-muted">{group._count}</span>
          </Link>
        ))}
      </div>

      <Card>
        {entries.length === 0 ? (
          <EmptyState title="No audit entries" description="Nothing matches that filter." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>When</Th>
                <Th>Action</Th>
                <Th>Summary</Th>
                <Th className="hidden lg:table-cell">Actor</Th>
                <Th className="hidden xl:table-cell">Reason</Th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr
                  key={entry.id}
                  className={cn(HIGH_IMPACT.test(entry.action) && "bg-prize-500/[0.03]")}
                >
                  <Td className="whitespace-nowrap text-muted">
                    {formatDate(entry.createdAt, true)}
                  </Td>
                  <Td>
                    <Badge tone={HIGH_IMPACT.test(entry.action) ? "prize" : "muted"}>
                      {entry.action}
                    </Badge>
                  </Td>
                  <Td className="max-w-md text-white/85">{entry.summary}</Td>
                  <Td className="hidden text-muted lg:table-cell">
                    {entry.actor?.profile?.displayName ?? entry.actor?.email ?? "system"}
                    {entry.actorRole && (
                      <span className="ml-1.5 text-2xs uppercase tracking-wider text-muted-soft">
                        {entry.actorRole}
                      </span>
                    )}
                  </Td>
                  <Td className="hidden max-w-xs truncate text-muted xl:table-cell">
                    {entry.reason ?? "—"}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
