import type { Metadata } from "next";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { getPolicy } from "@/lib/compliance/service";
import { formatMoney } from "@/lib/money";
import { formatDate } from "@/lib/utils";
import { Alert, Card, DetailRow, EmptyState, SectionHeading, StatusBadge } from "@/components/ui";
import { KycAction } from "@/components/admin/kyc-action";

export const metadata: Metadata = { title: "KYC review" };
export const dynamic = "force-dynamic";

export default async function KycPage() {
  await requirePermission("kyc.review");

  const pending = await prisma.user.findMany({
    where: { kycStatus: { in: ["PENDING", "IN_REVIEW"] } },
    include: {
      profile: { select: { displayName: true } },
      wallet: { select: { lifetimeWithdrawalsCents: true, lifetimeDepositsCents: true } },
    },
    orderBy: { createdAt: "asc" },
    take: 50,
  });

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        eyebrow={`${pending.length} awaiting review`}
        title="Identity verification"
        description="Approving lifts withdrawal thresholds for the account. Every decision is audited."
      />

      <Alert tone="neutral" title="Placeholder integration">
        This build ships the verification workflow and its decision points, not a document-collection
        provider. No identity documents are collected or stored — wire a provider behind this queue
        before operating commercially.
      </Alert>

      {pending.length === 0 ? (
        <Card>
          <EmptyState title="Nothing to review" description="No accounts are awaiting verification." />
        </Card>
      ) : (
        <div className="space-y-4">
          {await Promise.all(
            pending.map(async (user) => {
              const policy = await getPolicy(user.countryCode, user.regionCode);
              return (
                <Card key={user.id} className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <p className="font-bold text-white">
                        {user.profile?.displayName ?? user.email}
                      </p>
                      <p className="text-xs text-muted">{user.email}</p>
                    </div>
                    <StatusBadge status={user.kycStatus} />
                  </div>

                  <div className="mt-4 space-y-1 border-y border-white/[0.06] py-3">
                    <DetailRow label="Market">
                      {user.countryCode ?? "—"}
                      {user.regionCode ? `-${user.regionCode}` : ""}
                    </DetailRow>
                    <DetailRow label="Verification required">
                      {policy.kycRequiredForPlay
                        ? "Upfront (market rule)"
                        : `Above ${formatMoney(policy.kycThresholdCents)} withdrawn`}
                    </DetailRow>
                    <DetailRow label="Lifetime deposits">
                      {formatMoney(user.wallet?.lifetimeDepositsCents ?? 0n)}
                    </DetailRow>
                    <DetailRow label="Lifetime withdrawn">
                      {formatMoney(user.wallet?.lifetimeWithdrawalsCents ?? 0n)}
                    </DetailRow>
                    <DetailRow label="Account created">{formatDate(user.createdAt)}</DetailRow>
                  </div>

                  <div className="mt-4">
                    <KycAction userId={user.id} />
                  </div>
                </Card>
              );
            }),
          )}
        </div>
      )}
    </div>
  );
}
