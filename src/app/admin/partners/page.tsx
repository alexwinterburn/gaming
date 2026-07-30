import type { Metadata } from "next";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { formatCompact, formatDate } from "@/lib/utils";
import {
  Avatar,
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
import { PartnerAction } from "@/components/admin/partner-action";

export const metadata: Metadata = { title: "Partners" };
export const dynamic = "force-dynamic";

export default async function PartnersAdminPage() {
  await requirePermission("partner.review");

  const [pending, approved] = await Promise.all([
    prisma.partner.findMany({
      where: { status: { in: ["APPLIED", "IN_REVIEW"] } },
      include: { user: { select: { email: true, createdAt: true, profile: { select: { avatarUrl: true } } } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.partner.findMany({
      where: { status: "APPROVED" },
      include: { _count: { select: { referrals: true } } },
      orderBy: { lifetimeEarnedCents: "desc" },
      take: 30,
    }),
  ]);

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        eyebrow={`${pending.length} applications`}
        title="Partner program"
        description="Approving grants the PARTNER role, activates the referral code and opens the partner dashboard."
      />

      <section>
        <h2 className="mb-4 text-lg font-bold text-white">Applications</h2>
        {pending.length === 0 ? (
          <Card>
            <EmptyState title="No applications waiting" />
          </Card>
        ) : (
          <div className="space-y-4">
            {pending.map((partner) => {
              const platforms = (partner.platforms ?? []) as {
                network: string;
                url: string;
                followers?: number;
              }[];
              return (
                <Card key={partner.id} className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex min-w-0 gap-3">
                      <Avatar name={partner.displayName} src={partner.user.profile?.avatarUrl} size="md" />
                      <div className="min-w-0">
                        <p className="font-bold text-white">{partner.displayName}</p>
                        <p className="text-xs text-muted">
                          @{partner.handle} · {partner.user.email}
                        </p>
                      </div>
                    </div>
                    <StatusBadge status={partner.status} />
                  </div>

                  <div className="mt-4 space-y-1 border-y border-white/[0.06] py-3">
                    <DetailRow label="Audience">{formatCompact(partner.audienceSize)}</DetailRow>
                    <DetailRow label="Referral code">
                      <span className="font-mono">{partner.referralCode}</span>
                    </DetailRow>
                    <DetailRow label="Applied">{formatDate(partner.createdAt)}</DetailRow>
                  </div>

                  {platforms.length > 0 && (
                    <div className="mt-4 flex flex-wrap gap-2">
                      {platforms.map((p) => (
                        <a
                          key={p.url}
                          href={p.url}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-xs text-white/75 hover:border-white/20"
                        >
                          {p.network}
                          {p.followers ? ` · ${formatCompact(p.followers)}` : ""}
                        </a>
                      ))}
                    </div>
                  )}

                  {partner.applicationNote && (
                    <p className="mt-4 rounded-lg bg-white/[0.03] p-3 text-sm text-white/75 text-pretty">
                      {partner.applicationNote}
                    </p>
                  )}

                  <div className="mt-5">
                    <PartnerAction partnerId={partner.id} />
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-4 text-lg font-bold text-white">Active partners</h2>
        <Card>
          {approved.length === 0 ? (
            <EmptyState title="No approved partners yet" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Partner</Th>
                  <Th>Code</Th>
                  <Th className="text-right">Rev share</Th>
                  <Th className="text-right">Referrals</Th>
                  <Th className="text-right">Earned</Th>
                </tr>
              </thead>
              <tbody>
                {approved.map((partner) => (
                  <tr key={partner.id}>
                    <Td>
                      <p className="font-medium text-white">{partner.displayName}</p>
                      <p className="text-xs text-muted">@{partner.handle}</p>
                    </Td>
                    <Td>
                      <Badge tone="muted">{partner.referralCode}</Badge>
                    </Td>
                    <Td className="tnum text-right">{partner.revShareBps / 100}%</Td>
                    <Td className="tnum text-right">{partner._count.referrals}</Td>
                    <Td className="tnum text-right font-bold text-volt-300">
                      {formatMoney(partner.lifetimeEarnedCents)}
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
