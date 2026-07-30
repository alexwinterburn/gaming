import type { Metadata } from "next";
import Link from "next/link";
import { requirePermission } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { prisma } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { cn, formatDate, formatRelative } from "@/lib/utils";
import {
  Alert,
  Badge,
  Card,
  DetailRow,
  EmptyState,
  SectionHeading,
  StatusBadge,
  Table,
  Td,
  Th,
} from "@/components/ui";
import { ReviewAction } from "@/components/admin/review-action";

export const metadata: Metadata = { title: "Payouts" };
export const dynamic = "force-dynamic";

type Check = { code: string; label: string; passed: boolean; detail: string; severity: string };

export default async function PayoutsPage() {
  const actor = await requirePermission("payout.review");
  const canApprove = can(actor.role, "payout.approve");

  const [pending, recent, totals] = await Promise.all([
    prisma.withdrawalRequest.findMany({
      where: { status: { in: ["REQUESTED", "COMPLIANCE_HOLD"] } },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            kycStatus: true,
            countryCode: true,
            createdAt: true,
            profile: { select: { displayName: true } },
            riskProfile: { select: { score: true, level: true } },
            wallet: { select: { lifetimeDepositsCents: true, lifetimeWithdrawalsCents: true } },
          },
        },
      },
      orderBy: [{ status: "desc" }, { requestedAt: "asc" }],
    }),
    prisma.withdrawalRequest.findMany({
      where: { status: { in: ["APPROVED", "PROCESSING", "PAID", "REJECTED", "FAILED"] } },
      include: { user: { select: { email: true, profile: { select: { displayName: true } } } } },
      orderBy: { requestedAt: "desc" },
      take: 25,
    }),
    prisma.withdrawalRequest.aggregate({
      where: { status: { in: ["REQUESTED", "COMPLIANCE_HOLD"] } },
      _sum: { amountCents: true },
    }),
  ]);

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        eyebrow={`${pending.length} awaiting decision · ${formatMoney(totals._sum.amountCents ?? 0n)}`}
        title="Payout approvals"
        description="Compliance checks were run when the request was made and are attached to it. Funds already sit in pending — approving releases them, rejecting returns them."
      />

      {!canApprove && (
        <Alert tone="neutral" title="Read-only">
          Your role can review payouts but not approve them. Escalate to an admin to action.
        </Alert>
      )}

      {pending.length === 0 ? (
        <Card>
          <EmptyState title="No payouts waiting" description="Everything requested has been actioned." />
        </Card>
      ) : (
        <div className="space-y-4">
          {pending.map((w) => {
            const checks = (w.complianceChecks ?? []) as unknown as Check[];
            const failed = checks.filter((c) => !c.passed);
            const accountAgeDays = Math.floor(
              (Date.now() - w.user.createdAt.getTime()) / 86_400_000,
            );
            const deposits = w.user.wallet?.lifetimeDepositsCents ?? 0n;
            const withdrawn = w.user.wallet?.lifetimeWithdrawalsCents ?? 0n;

            return (
              <Card
                key={w.id}
                className={cn(
                  "p-5",
                  w.status === "COMPLIANCE_HOLD" && "border-prize-500/30",
                  w.riskLevel === "HIGH" || w.riskLevel === "CRITICAL"
                    ? "border-danger-500/30"
                    : undefined,
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Link
                        href={`/admin/users?q=${encodeURIComponent(w.user.email)}`}
                        className="font-bold text-white hover:underline"
                      >
                        {w.user.profile?.displayName ?? w.user.email}
                      </Link>
                      <Badge tone="muted">{w.user.countryCode ?? "—"}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      {w.user.email} · account {accountAgeDays}d old · requested{" "}
                      {formatRelative(w.requestedAt)}
                    </p>
                  </div>

                  <div className="text-right">
                    <p className="tnum text-2xl font-bold text-white">
                      {formatMoney(w.amountCents)}
                    </p>
                    <div className="mt-1 flex items-center justify-end gap-1.5">
                      <StatusBadge status={w.status} />
                      <Badge
                        tone={
                          w.riskLevel === "CRITICAL" || w.riskLevel === "HIGH"
                            ? "danger"
                            : w.riskLevel === "MEDIUM"
                              ? "prize"
                              : "volt"
                        }
                      >
                        {w.riskLevel} risk
                      </Badge>
                    </div>
                  </div>
                </div>

                <div className="mt-4 grid gap-4 border-y border-white/[0.06] py-4 sm:grid-cols-2">
                  <div className="space-y-1">
                    <DetailRow label="Method">{w.method.replace(/_/g, " ")}</DetailRow>
                    <DetailRow label="Net to player">{formatMoney(w.netCents)}</DetailRow>
                    <DetailRow label="KYC">{w.user.kycStatus.replace(/_/g, " ")}</DetailRow>
                  </div>
                  <div className="space-y-1">
                    <DetailRow label="Lifetime deposits">{formatMoney(deposits)}</DetailRow>
                    <DetailRow label="Lifetime withdrawn">{formatMoney(withdrawn)}</DetailRow>
                    <DetailRow label="Risk score">
                      {w.user.riskProfile ? `${w.user.riskProfile.score}/100` : "not scored"}
                    </DetailRow>
                  </div>
                </div>

                {failed.length > 0 ? (
                  <div className="mt-4">
                    <p className="label mb-2 text-danger-400">Failing checks</p>
                    <ul className="space-y-1.5">
                      {failed.map((check) => (
                        <li key={check.code} className="flex gap-3 text-sm">
                          <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-danger-500/20 text-[10px] font-bold text-danger-400">
                            ✕
                          </span>
                          <span className="min-w-0">
                            <span className="font-medium text-white">{check.label}</span>
                            <span className="block text-xs text-muted text-pretty">
                              {check.detail}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="mt-4 text-sm text-volt-300">
                    ✓ All {checks.length} compliance checks passed.
                  </p>
                )}

                {canApprove && (
                  <div className="mt-5">
                    <ReviewAction
                      endpoint="/api/admin/payouts"
                      payloadKey="withdrawalId"
                      id={w.id}
                      approveLabel="Approve payout"
                      rejectLabel="Reject"
                      noteField="note"
                      rejectNoteField="reason"
                    />
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <section>
        <h2 className="mb-4 text-lg font-bold text-white">Recent decisions</h2>
        <Card>
          {recent.length === 0 ? (
            <EmptyState title="No history yet" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Player</Th>
                  <Th className="text-right">Amount</Th>
                  <Th>Status</Th>
                  <Th className="hidden sm:table-cell">Requested</Th>
                  <Th className="hidden md:table-cell">Note</Th>
                </tr>
              </thead>
              <tbody>
                {recent.map((w) => (
                  <tr key={w.id}>
                    <Td className="font-medium text-white">
                      {w.user.profile?.displayName ?? w.user.email}
                    </Td>
                    <Td className="tnum text-right font-bold">{formatMoney(w.amountCents)}</Td>
                    <Td>
                      <StatusBadge status={w.status} />
                    </Td>
                    <Td className="hidden text-muted sm:table-cell">
                      {formatDate(w.requestedAt)}
                    </Td>
                    <Td className="hidden max-w-xs truncate text-muted md:table-cell">
                      {w.reviewNote ?? w.failureReason ?? "—"}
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
