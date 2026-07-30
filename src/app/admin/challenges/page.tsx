import type { Metadata } from "next";
import { requirePermission } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { prisma } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { formatCountdown, formatDate, titleCase } from "@/lib/utils";
import { describeObjective, parseObjectives } from "@/lib/challenges/objectives";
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
import { ChallengeActionsAdmin } from "@/components/admin/challenge-actions";
import { CreateChallengeForm } from "@/components/admin/create-challenge";

export const metadata: Metadata = { title: "Challenges" };
export const dynamic = "force-dynamic";

export default async function AdminChallengesPage() {
  const actor = await requirePermission("challenge.read");
  const canManage = can(actor.role, "challenge.manage");

  const [challenges, games, stats] = await Promise.all([
    prisma.challenge.findMany({
      where: { deletedAt: null },
      include: {
        game: { select: { name: true, accentHex: true } },
        _count: { select: { entries: true } },
      },
      orderBy: [{ status: "asc" }, { expiresAt: "asc" }],
      take: 80,
    }),
    prisma.game.findMany({ where: { isActive: true }, orderBy: { sortOrder: "asc" } }),
    prisma.challenge.groupBy({ by: ["status"], _count: true }),
  ]);

  const countOf = (status: string) => stats.find((s) => s.status === status)?._count ?? 0;

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        title="Challenges"
        description="Create, lock, cancel and settle. Cancelling always refunds every outstanding entry in full."
      />

      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Open" value={countOf("OPEN")} tone="volt" />
        <Stat label="Locked" value={countOf("LOCKED")} />
        <Stat label="Awaiting verification" value={countOf("AWAITING_VERIFICATION")} tone="prize" />
        <Stat label="Settled" value={countOf("SETTLED")} />
      </div>

      {canManage && (
        <section>
          <h2 className="mb-4 text-lg font-bold text-white">Create a challenge</h2>
          <CreateChallengeForm games={games.map((g) => ({ id: g.id, name: g.name, statKeys: g.statKeys }))} />
        </section>
      )}

      <section>
        <h2 className="mb-4 text-lg font-bold text-white">All challenges</h2>
        <Card>
          {challenges.length === 0 ? (
            <EmptyState title="No challenges yet" description="Create one above to get started." />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Challenge</Th>
                  <Th>Status</Th>
                  <Th className="hidden text-right md:table-cell">Entry</Th>
                  <Th className="text-right">Prize</Th>
                  <Th className="hidden text-right sm:table-cell">Entrants</Th>
                  <Th className="hidden lg:table-cell">Closes</Th>
                  {canManage && <Th className="text-right">Actions</Th>}
                </tr>
              </thead>
              <tbody>
                {challenges.map((c) => {
                  const objectives = parseObjectives(c.objectives);
                  return (
                    <tr key={c.id} className="align-top">
                      <Td>
                        <div className="flex items-start gap-2.5">
                          <span
                            className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: c.game.accentHex }}
                          />
                          <div className="min-w-0">
                            <p className="font-medium text-white">{c.title}</p>
                            <p className="text-xs text-muted">
                              {c.game.name} · {titleCase(c.format)}
                            </p>
                            {objectives[0] && (
                              <p className="mt-1 max-w-xs truncate text-2xs text-muted-soft">
                                {describeObjective(objectives[0])}
                              </p>
                            )}
                          </div>
                        </div>
                      </Td>
                      <Td>
                        <StatusBadge status={c.status} />
                        {c.isFeatured && (
                          <Badge tone="volt" className="mt-1">
                            Featured
                          </Badge>
                        )}
                      </Td>
                      <Td className="tnum hidden text-right md:table-cell">
                        {c.entryFeeCents > 0n ? formatMoney(c.entryFeeCents) : "Free"}
                      </Td>
                      <Td className="tnum text-right font-bold text-volt-300">
                        {formatMoney(c.prizeCents)}
                      </Td>
                      <Td className="tnum hidden text-right sm:table-cell">
                        {c._count.entries}
                        {c.maxEntrants > 1 && (
                          <span className="text-muted">/{c.maxEntrants}</span>
                        )}
                      </Td>
                      <Td className="hidden text-muted lg:table-cell">
                        {c.status === "OPEN"
                          ? formatCountdown(c.expiresAt)
                          : formatDate(c.expiresAt)}
                      </Td>
                      {canManage && (
                        <Td className="text-right">
                          <ChallengeActionsAdmin challengeId={c.id} status={c.status} />
                        </Td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}
        </Card>
      </section>
    </div>
  );
}
