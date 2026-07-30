import type { Metadata } from "next";
import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { requirePermission } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { prisma } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { cn, formatDate } from "@/lib/utils";
import {
  Avatar,
  Badge,
  Card,
  EmptyState,
  SectionHeading,
  StatusBadge,
  Table,
  Td,
  Th,
} from "@/components/ui";
import { UserSearch } from "@/components/admin/user-search";
import { UserStatusControl } from "@/components/admin/user-status";

export const metadata: Metadata = { title: "Users" };
export const dynamic = "force-dynamic";

const STATUSES = ["", "ACTIVE", "PENDING", "RESTRICTED", "SUSPENDED", "CLOSED"];

export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; role?: string }>;
}) {
  const actor = await requirePermission("user.read");
  const params = await searchParams;
  const canUpdate = can(actor.role, "user.update_status");

  const where: Prisma.UserWhereInput = {
    ...(params.q
      ? {
          OR: [
            { email: { contains: params.q, mode: "insensitive" } },
            { profile: { displayName: { contains: params.q, mode: "insensitive" } } },
            { id: params.q },
          ],
        }
      : {}),
    ...(params.status ? { status: params.status as never } : {}),
    ...(params.role ? { role: params.role as never } : {}),
  };

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      include: {
        profile: { select: { displayName: true, avatarUrl: true } },
        wallet: { select: { availableCents: true, frozen: true, lifetimeWinningsCents: true } },
        riskProfile: { select: { score: true, level: true } },
        _count: { select: { entries: true, fraudFlags: true, gameAccounts: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.user.count({ where }),
  ]);

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        eyebrow={`${total} matching`}
        title="Users"
        description="Search by email, display name or ID. Status changes are audited and take effect immediately."
      />

      <Card className="p-4">
        <UserSearch defaultQuery={params.q ?? ""} />
        <div className="mt-3 flex flex-wrap gap-2">
          {STATUSES.map((status) => {
            const sp = new URLSearchParams();
            if (params.q) sp.set("q", params.q);
            if (status) sp.set("status", status);
            return (
              <Link
                key={status || "all"}
                href={`/admin/users${sp.toString() ? `?${sp}` : ""}`}
                className={cn(
                  "rounded-full border px-3 py-1.5 text-sm font-medium transition-colors",
                  (params.status ?? "") === status
                    ? "border-surge-500/40 bg-surge-500/10 text-surge-400"
                    : "border-white/[0.08] bg-white/[0.02] text-white/60 hover:text-white",
                )}
              >
                {status || "All"}
              </Link>
            );
          })}
        </div>
      </Card>

      {users.length === 0 ? (
        <Card>
          <EmptyState
            title="No users match"
            description="Try a different search term or clear the status filter."
          />
        </Card>
      ) : (
        <Card>
          <Table>
            <thead>
              <tr>
                <Th>Player</Th>
                <Th>Status</Th>
                <Th className="hidden text-right lg:table-cell">Balance</Th>
                <Th className="hidden text-right md:table-cell">Entries</Th>
                <Th className="hidden text-right lg:table-cell">Risk</Th>
                <Th className="hidden md:table-cell">Joined</Th>
                {canUpdate && <Th className="text-right">Action</Th>}
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className="align-top transition-colors hover:bg-white/[0.02]">
                  <Td>
                    <div className="flex items-center gap-3">
                      <Avatar
                        name={u.profile?.displayName ?? u.email}
                        src={u.profile?.avatarUrl}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="truncate font-medium text-white">
                          {u.profile?.displayName ?? "—"}
                        </p>
                        <p className="truncate text-xs text-muted">{u.email}</p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {u.role !== "PLAYER" && <Badge tone="surge">{u.role}</Badge>}
                          {u.countryCode && <Badge tone="muted">{u.countryCode}</Badge>}
                          {u.kycStatus === "APPROVED" && <Badge tone="volt">KYC</Badge>}
                          {u._count.fraudFlags > 0 && (
                            <Badge tone="danger">{u._count.fraudFlags} flags</Badge>
                          )}
                        </div>
                      </div>
                    </div>
                  </Td>
                  <Td>
                    <StatusBadge status={u.status} />
                    {u.statusReason && (
                      <p className="mt-1 max-w-[16rem] text-2xs text-muted">{u.statusReason}</p>
                    )}
                  </Td>
                  <Td className="tnum hidden text-right lg:table-cell">
                    <span className="font-bold text-white">
                      {formatMoney(u.wallet?.availableCents ?? 0n)}
                    </span>
                    {u.wallet?.frozen && (
                      <span className="mt-0.5 block text-2xs text-danger-400">frozen</span>
                    )}
                  </Td>
                  <Td className="tnum hidden text-right md:table-cell">{u._count.entries}</Td>
                  <Td className="tnum hidden text-right lg:table-cell">
                    {u.riskProfile ? (
                      <span
                        className={cn(
                          "font-bold",
                          u.riskProfile.score >= 45 ? "text-danger-400" : "text-muted",
                        )}
                      >
                        {u.riskProfile.score}
                      </span>
                    ) : (
                      <span className="text-muted-soft">—</span>
                    )}
                  </Td>
                  <Td className="hidden text-muted md:table-cell">{formatDate(u.createdAt)}</Td>
                  {canUpdate && (
                    <Td className="text-right">
                      <UserStatusControl userId={u.id} currentStatus={u.status} />
                    </Td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
    </div>
  );
}
