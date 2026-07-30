import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { getWallet } from "@/lib/wallet/service";
import { listWithdrawals, MIN_WITHDRAWAL_CENTS } from "@/lib/wallet/withdrawals";
import { checkWithdrawalEligibility } from "@/lib/compliance/service";
import { formatMoney } from "@/lib/money";
import { formatDate } from "@/lib/utils";
import {
  Alert,
  Card,
  DetailRow,
  EmptyState,
  SectionHeading,
  StatusBadge,
} from "@/components/ui";
import { WithdrawForm } from "@/components/app/withdraw-form";
import { CancelWithdrawalButton } from "@/components/app/cancel-withdrawal";

export const metadata: Metadata = { title: "Withdraw" };
export const dynamic = "force-dynamic";

export default async function WithdrawPage() {
  const sessionUser = await requireUser();

  const [user, wallet, withdrawals] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: sessionUser.id } }),
    getWallet(sessionUser.id),
    listWithdrawals(sessionUser.id, 15),
  ]);

  // Preview the gate before they type anything, so requirements are visible upfront.
  const gate = await checkWithdrawalEligibility({
    user,
    amountCents: wallet.availableCents > 0n ? wallet.availableCents : MIN_WITHDRAWAL_CENTS,
  });

  const openRequest = withdrawals.find((w) =>
    ["REQUESTED", "COMPLIANCE_HOLD", "APPROVED", "PROCESSING"].includes(w.status),
  );

  const disabled =
    Boolean(openRequest) || wallet.frozen || wallet.availableCents < MIN_WITHDRAWAL_CENTS;

  const disabledReason = openRequest
    ? "You already have a withdrawal in progress. It needs to complete before you can request another."
    : wallet.frozen
      ? (wallet.frozenReason ?? "Your wallet is on hold.")
      : wallet.availableCents < MIN_WITHDRAWAL_CENTS
        ? `You need at least ${formatMoney(MIN_WITHDRAWAL_CENTS)} available to withdraw.`
        : undefined;

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        title="Withdraw"
        description="Every check we run is shown to you. If something is blocking a payout, you'll see exactly which one and what clears it."
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6 lg:order-1">
          {/* Open request */}
          {openRequest && (
            <Card className="p-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-base font-bold text-white">Request in progress</h2>
                <StatusBadge status={openRequest.status} />
              </div>

              <div className="mt-4 space-y-1">
                <DetailRow label="Amount">{formatMoney(openRequest.amountCents)}</DetailRow>
                <DetailRow label="You receive">{formatMoney(openRequest.netCents)}</DetailRow>
                <DetailRow label="Method">
                  {openRequest.method.replace(/_/g, " ")}
                </DetailRow>
                <DetailRow label="Requested">{formatDate(openRequest.requestedAt, true)}</DetailRow>
                <DetailRow label="Risk level">{openRequest.riskLevel}</DetailRow>
              </div>

              {openRequest.status === "COMPLIANCE_HOLD" &&
                Array.isArray(openRequest.complianceChecks) && (
                  <div className="mt-5 border-t border-white/[0.06] pt-4">
                    <p className="label mb-3">What&apos;s blocking it</p>
                    <ul className="space-y-2">
                      {(openRequest.complianceChecks as { code: string; label: string; passed: boolean; detail: string }[])
                        .filter((c) => !c.passed)
                        .map((check) => (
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
                )}

              {openRequest.reviewNote && (
                <p className="mt-4 rounded-lg bg-white/[0.03] p-3 text-sm text-white/75">
                  {openRequest.reviewNote}
                </p>
              )}

              {["REQUESTED", "COMPLIANCE_HOLD"].includes(openRequest.status) && (
                <div className="mt-5">
                  <CancelWithdrawalButton withdrawalId={openRequest.id} />
                </div>
              )}
            </Card>
          )}

          <WithdrawForm
            availableCents={Number(wallet.availableCents)}
            minCents={Number(MIN_WITHDRAWAL_CENTS)}
            disabled={disabled}
            disabledReason={disabledReason}
          />

          {/* History */}
          <Card>
            <div className="border-b border-white/[0.06] p-5">
              <h2 className="text-base font-bold text-white">Withdrawal history</h2>
            </div>
            {withdrawals.length === 0 ? (
              <EmptyState
                title="No withdrawals yet"
                description="Win a challenge and your prize lands in your available balance, ready to withdraw."
              />
            ) : (
              <ul className="divide-y divide-white/[0.04]">
                {withdrawals.map((w) => (
                  <li key={w.id} className="flex items-center gap-4 p-4">
                    <div className="min-w-0 flex-1">
                      <p className="tnum text-sm font-bold text-white">
                        {formatMoney(w.amountCents)}
                      </p>
                      <p className="text-xs text-muted">
                        {w.method.replace(/_/g, " ")} · {formatDate(w.requestedAt, true)}
                      </p>
                      {w.failureReason && (
                        <p className="mt-1 text-xs text-danger-400">{w.failureReason}</p>
                      )}
                    </div>
                    <StatusBadge status={w.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        {/* Sidebar: standing checks */}
        <div className="space-y-4 lg:order-2">
          <Card className="p-5">
            <p className="label mb-3">Your standing</p>
            <ul className="space-y-2.5">
              {gate.checks.map((check) => (
                <li key={check.code} className="flex gap-3 text-sm">
                  <span
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                      check.passed
                        ? "bg-volt-400/20 text-volt-300"
                        : check.severity === "blocking"
                          ? "bg-danger-500/20 text-danger-400"
                          : "bg-prize-500/20 text-prize-400"
                    }`}
                  >
                    {check.passed ? "✓" : "!"}
                  </span>
                  <span className="min-w-0">
                    <span className="font-medium text-white">{check.label}</span>
                    <span className="block text-xs text-muted text-pretty">{check.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Card>

          <Alert tone="neutral" title="Timing">
            <p className="mt-1 text-pretty">
              Requests that clear every check are released the same day. Anything routed to review is
              typically decided within 24 hours, and your funds sit safely in pending until then.
            </p>
          </Alert>
        </div>
      </div>
    </div>
  );
}
