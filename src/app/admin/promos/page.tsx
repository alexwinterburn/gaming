import type { Metadata } from "next";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { formatDate, titleCase } from "@/lib/utils";
import { Badge, Card, EmptyState, SectionHeading, Table, Td, Th } from "@/components/ui";
import { PromoEditor } from "@/components/admin/promo-editor";

export const metadata: Metadata = { title: "Promotions" };
export const dynamic = "force-dynamic";

export default async function PromosPage() {
  await requirePermission("promo.manage");
  const promos = await prisma.promoCampaign.findMany({
    where: { deletedAt: null },
    orderBy: { createdAt: "desc" },
  });

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        title="Promotions"
        description="Deposit matches, free entries, rake-free windows and referral bonuses. Promotional credit is funded from the platform promotion account."
      />

      <PromoEditor />

      <Card>
        {promos.length === 0 ? (
          <EmptyState title="No promotions" description="Create one above." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Code</Th>
                <Th>Type</Th>
                <Th>Status</Th>
                <Th className="text-right">Value</Th>
                <Th className="hidden text-right sm:table-cell">Redemptions</Th>
                <Th className="hidden md:table-cell">Window</Th>
              </tr>
            </thead>
            <tbody>
              {promos.map((promo) => (
                <tr key={promo.id}>
                  <Td>
                    <p className="font-mono font-bold text-white">{promo.code}</p>
                    <p className="text-xs text-muted">{promo.name}</p>
                  </Td>
                  <Td className="text-muted">{titleCase(promo.type)}</Td>
                  <Td>
                    <Badge
                      tone={
                        promo.status === "ACTIVE"
                          ? "volt"
                          : promo.status === "PAUSED"
                            ? "prize"
                            : "muted"
                      }
                    >
                      {promo.status}
                    </Badge>
                  </Td>
                  <Td className="tnum text-right">
                    {promo.valueCents > 0n
                      ? formatMoney(promo.valueCents)
                      : promo.valueBps > 0
                        ? `${promo.valueBps / 100}%`
                        : "—"}
                  </Td>
                  <Td className="tnum hidden text-right sm:table-cell">
                    {promo.redemptions}
                    {promo.maxRedemptions > 0 && (
                      <span className="text-muted">/{promo.maxRedemptions}</span>
                    )}
                  </Td>
                  <Td className="hidden text-muted md:table-cell">
                    {formatDate(promo.startsAt)}
                    {promo.endsAt ? ` – ${formatDate(promo.endsAt)}` : " – open"}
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
