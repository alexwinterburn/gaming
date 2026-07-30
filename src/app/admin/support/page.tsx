import type { Metadata } from "next";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { formatRelative, titleCase, cn } from "@/lib/utils";
import {
  Avatar,
  Badge,
  Card,
  EmptyState,
  SectionHeading,
  Stat,
  StatusBadge,
} from "@/components/ui";

export const metadata: Metadata = { title: "Support" };
export const dynamic = "force-dynamic";

const PRIORITY_TONE = { URGENT: "danger", HIGH: "danger", NORMAL: "prize", LOW: "muted" } as const;

export default async function SupportPage() {
  await requirePermission("support.read");

  const [tickets, counts] = await Promise.all([
    prisma.supportTicket.findMany({
      where: { status: { in: ["OPEN", "WAITING_ON_SUPPORT", "WAITING_ON_USER"] } },
      include: {
        user: {
          select: {
            email: true,
            status: true,
            profile: { select: { displayName: true, avatarUrl: true } },
          },
        },
        assignee: { select: { profile: { select: { displayName: true } } } },
        messages: { orderBy: { createdAt: "asc" }, take: 1 },
        _count: { select: { messages: true } },
      },
      orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
      take: 60,
    }),
    prisma.supportTicket.groupBy({ by: ["status"], _count: true }),
  ]);

  const countOf = (s: string) => counts.find((c) => c.status === s)?._count ?? 0;

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        eyebrow={`${tickets.length} open`}
        title="Support queue"
        description="Payments and verification tickets are auto-prioritised because they involve someone's money."
      />

      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Open" value={countOf("OPEN")} />
        <Stat label="Waiting on us" value={countOf("WAITING_ON_SUPPORT")} tone="prize" />
        <Stat label="Waiting on player" value={countOf("WAITING_ON_USER")} />
        <Stat label="Resolved" value={countOf("RESOLVED") + countOf("CLOSED")} />
      </div>

      {tickets.length === 0 ? (
        <Card>
          <EmptyState title="Queue is clear" description="No open support tickets." />
        </Card>
      ) : (
        <div className="space-y-3">
          {tickets.map((ticket) => (
            <Card
              key={ticket.id}
              className={cn(
                "p-5",
                (ticket.priority === "URGENT" || ticket.priority === "HIGH") &&
                  "border-danger-500/25",
              )}
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex min-w-0 gap-3">
                  <Avatar
                    name={ticket.user.profile?.displayName ?? ticket.user.email}
                    src={ticket.user.profile?.avatarUrl}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <p className="font-bold text-white">
                      <span className="tnum mr-2 text-muted">#{ticket.number}</span>
                      {ticket.subject}
                    </p>
                    <p className="mt-0.5 text-xs text-muted">
                      {ticket.user.profile?.displayName ?? ticket.user.email} ·{" "}
                      {formatRelative(ticket.createdAt)} · {ticket._count.messages} message
                      {ticket._count.messages === 1 ? "" : "s"}
                    </p>
                    {ticket.messages[0] && (
                      <p className="mt-2 line-clamp-2 max-w-2xl text-sm text-white/70 text-pretty">
                        {ticket.messages[0].body}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-col items-end gap-1.5">
                  <div className="flex items-center gap-1.5">
                    <Badge tone={PRIORITY_TONE[ticket.priority]}>{ticket.priority}</Badge>
                    <StatusBadge status={ticket.status} />
                  </div>
                  <Badge tone="muted">{titleCase(ticket.category)}</Badge>
                  {ticket.assignee?.profile && (
                    <span className="text-2xs text-muted">
                      → {ticket.assignee.profile.displayName}
                    </span>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
