import type { Metadata } from "next";
import { requirePermission } from "@/lib/auth/session";
import { getReviewQueue } from "@/lib/verification/service";
import { formatMoney } from "@/lib/money";
import { formatRelative, cn } from "@/lib/utils";
import { formatStatValue, statLabel } from "@/lib/challenges/objectives";
import {
  Alert,
  Avatar,
  Badge,
  Card,
  EmptyState,
  SectionHeading,
  StatusBadge,
} from "@/components/ui";
import { ReviewAction } from "@/components/admin/review-action";

export const metadata: Metadata = { title: "Verifications" };
export const dynamic = "force-dynamic";

type AutoCheck = { rule: string; label: string; passed: boolean; detail: string; weight: number };
type Discrepancy = { stat: string; claimed: number | null; observed: number | null; delta: number };

export default async function VerificationsPage() {
  await requirePermission("verification.review");
  const queue = await getReviewQueue({ limit: 60 });

  const breaches = queue.filter((c) => c.slaDueAt && c.slaDueAt < new Date()).length;

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        eyebrow={`${queue.length} in queue`}
        title="Match verification"
        description="Every case arrives with the automated checks already run and discrepancies pre-computed. Decide, don't investigate from scratch."
      />

      {breaches > 0 && (
        <Alert tone="danger" title={`${breaches} past SLA`}>
          These players were promised a decision within 24 hours.
        </Alert>
      )}

      {queue.length === 0 ? (
        <Card>
          <EmptyState
            title="Queue is clear"
            description="Every submitted result has been decided. Auto-passed cases settle without reaching this queue."
          />
        </Card>
      ) : (
        <div className="space-y-4">
          {queue.map((vcase) => {
            const checks = (vcase.autoChecks ?? []) as unknown as AutoCheck[];
            const discrepancies = (vcase.discrepancies ?? []) as unknown as Discrepancy[];
            const failed = checks.filter((c) => !c.passed);
            const overdue = vcase.slaDueAt && vcase.slaDueAt < new Date();
            const observed = (vcase.observedStats ?? {}) as Record<string, number>;

            return (
              <Card key={vcase.id} className={cn("p-5", overdue && "border-danger-500/30")}>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar
                      name={vcase.user.profile?.displayName ?? vcase.user.email}
                      src={vcase.user.profile?.avatarUrl}
                      size="md"
                    />
                    <div className="min-w-0">
                      <p className="truncate font-bold text-white">
                        {vcase.user.profile?.displayName ?? vcase.user.email}
                      </p>
                      <p className="truncate text-xs text-muted">
                        {vcase.entry?.challenge.title ?? "Unattached case"} ·{" "}
                        {vcase.entry?.challenge.game.name}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1.5">
                    <div className="flex items-center gap-2">
                      <StatusBadge status={vcase.status} />
                      <Badge tone="muted">{vcase.source.replace(/_/g, " ")}</Badge>
                    </div>
                    <span
                      className={cn(
                        "text-2xs",
                        overdue ? "font-semibold text-danger-400" : "text-muted",
                      )}
                    >
                      {overdue ? "Overdue " : "Opened "}
                      {formatRelative(vcase.createdAt)}
                    </span>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 border-y border-white/[0.06] py-3 text-sm">
                  <span className="text-muted">
                    Prize{" "}
                    <span className="tnum font-bold text-volt-300">
                      {vcase.entry ? formatMoney(vcase.entry.challenge.prizeCents) : "—"}
                    </span>
                  </span>
                  <span className="text-muted">
                    Auto score{" "}
                    <span
                      className={cn(
                        "tnum font-bold",
                        vcase.autoScore >= 0.9 ? "text-volt-300" : "text-prize-400",
                      )}
                    >
                      {Math.round(vcase.autoScore * 100)}%
                    </span>
                  </span>
                  <span className="text-muted">
                    Evidence <span className="font-bold text-white">{vcase.evidence.length}</span>
                  </span>
                </div>

                {/* Failed checks first — that's what the reviewer is deciding on. */}
                {failed.length > 0 && (
                  <div className="mt-4">
                    <p className="label mb-2 text-danger-400">Failed checks</p>
                    <ul className="space-y-1.5">
                      {failed.map((check) => (
                        <li key={check.rule} className="flex gap-3 text-sm">
                          <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-danger-500/20 text-[10px] font-bold text-danger-400">
                            ✕
                          </span>
                          <span className="min-w-0">
                            <span className="font-medium text-white">{check.label}</span>
                            {check.weight >= 3 && (
                              <span className="ml-2 text-2xs uppercase tracking-wider text-danger-400">
                                hard fail
                              </span>
                            )}
                            <span className="block text-xs text-muted text-pretty">
                              {check.detail}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {discrepancies.length > 0 && (
                  <div className="mt-4">
                    <p className="label mb-2">Claimed vs observed</p>
                    <div className="flex flex-wrap gap-2">
                      {discrepancies.map((d) => (
                        <span
                          key={d.stat}
                          className="tnum rounded-lg border border-prize-500/25 bg-prize-500/[0.07] px-2.5 py-1 text-xs text-prize-400"
                        >
                          {statLabel(d.stat)}: {d.claimed ?? "—"} vs {d.observed ?? "—"}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {Object.keys(observed).length > 0 && (
                  <div className="mt-4">
                    <p className="label mb-2">Observed match</p>
                    <div className="flex flex-wrap gap-2">
                      {Object.entries(observed)
                        .slice(0, 8)
                        .map(([key, value]) => (
                          <span
                            key={key}
                            className="tnum rounded-lg bg-white/[0.04] px-2.5 py-1 text-xs text-white/75"
                          >
                            {statLabel(key)} {formatStatValue(key, value)}
                          </span>
                        ))}
                    </div>
                  </div>
                )}

                <div className="mt-5">
                  <ReviewAction
                    endpoint="/api/admin/verifications"
                    payloadKey="caseId"
                    id={vcase.id}
                    approveLabel="Approve result"
                    rejectLabel="Reject result"
                    requireNoteOnApprove
                    minNoteLength={4}
                  />
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
