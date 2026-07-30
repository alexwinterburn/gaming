import type { Metadata } from "next";
import { requirePermission } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { prisma } from "@/lib/db";
import { findImbalancedTransactions } from "@/lib/wallet/ledger";
import { formatMoney } from "@/lib/money";
import { formatDate, titleCase, cn } from "@/lib/utils";
import {
  Alert,
  Badge,
  Card,
  EmptyState,
  SectionHeading,
  Stat,
  Table,
  Td,
  Th,
} from "@/components/ui";
import { AdjustBalance } from "@/components/admin/adjust-balance";

export const metadata: Metadata = { title: "Wallets & ledger" };
export const dynamic = "force-dynamic";

export default async function WalletsPage() {
  const actor = await requirePermission("wallet.read");
  const canAdjust = can(actor.role, "wallet.adjust");

  const [systemAccounts, recentTx, playerLiability, frozen, imbalanced] = await Promise.all([
    prisma.ledgerAccount.findMany({
      where: { walletId: null },
      orderBy: { type: "asc" },
    }),
    prisma.ledgerTransaction.findMany({
      include: {
        entries: { include: { account: { select: { type: true, wallet: { select: { userId: true } } } } } },
      },
      orderBy: { postedAt: "desc" },
      take: 40,
    }),
    prisma.wallet.aggregate({
      _sum: { availableCents: true, reservedCents: true, pendingCents: true },
    }),
    prisma.wallet.findMany({
      where: { frozen: true },
      include: { user: { select: { email: true, profile: { select: { displayName: true } } } } },
      take: 20,
    }),
    findImbalancedTransactions(undefined, 10),
  ]);

  const totalLiability =
    (playerLiability._sum.availableCents ?? 0n) +
    (playerLiability._sum.reservedCents ?? 0n) +
    (playerLiability._sum.pendingCents ?? 0n);

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        eyebrow="Double-entry"
        title="Wallets & ledger"
        description="System account balances, player liability, and the raw transaction stream. Every transaction's entries must sum to zero."
      />

      {imbalanced.length > 0 ? (
        <Alert tone="danger" title="Ledger integrity failure">
          {imbalanced.length} transaction{imbalanced.length === 1 ? "" : "s"} do not balance. Escalate
          immediately — this means money was created or destroyed. IDs:{" "}
          <span className="font-mono">{imbalanced.map((t) => t.id).join(", ")}</span>
        </Alert>
      ) : (
        <Alert tone="volt" title="Ledger balanced">
          Every posted transaction sums to zero. Cached balances are reconciled against raw entries
          every 15 minutes by the maintenance worker.
        </Alert>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Player liability"
          value={formatMoney(totalLiability)}
          sub="what we owe players"
        />
        <Stat
          label="Available"
          value={formatMoney(playerLiability._sum.availableCents ?? 0n)}
          sub="spendable now"
          tone="volt"
        />
        <Stat
          label="Reserved"
          value={formatMoney(playerLiability._sum.reservedCents ?? 0n)}
          sub="held on live entries"
          tone="prize"
        />
        <Stat
          label="Pending payouts"
          value={formatMoney(playerLiability._sum.pendingCents ?? 0n)}
          sub="in flight"
        />
      </div>

      <section>
        <h2 className="mb-4 text-lg font-bold text-white">System accounts</h2>
        <Card>
          <Table>
            <thead>
              <tr>
                <Th>Account</Th>
                <Th className="text-right">Balance</Th>
                <Th className="hidden sm:table-cell">Meaning</Th>
              </tr>
            </thead>
            <tbody>
              {systemAccounts.map((account) => (
                <tr key={account.id}>
                  <Td className="font-medium text-white">{titleCase(account.type.replace("SYSTEM_", ""))}</Td>
                  <Td
                    className={cn(
                      "tnum text-right font-bold",
                      account.balanceCents < 0n ? "text-prize-400" : "text-white",
                    )}
                  >
                    {formatMoney(account.balanceCents)}
                  </Td>
                  <Td className="hidden text-muted sm:table-cell">
                    {SYSTEM_ACCOUNT_COPY[account.type] ?? ""}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <p className="border-t border-white/[0.06] p-4 text-xs text-muted text-pretty">
            System accounts are expected to carry negative balances — they are the counterparty to
            player funds. A negative prize pool between capture cycles is normal, not an error.
          </p>
        </Card>
      </section>

      {canAdjust && (
        <section>
          <h2 className="mb-4 text-lg font-bold text-white">Manual adjustment</h2>
          <AdjustBalance />
        </section>
      )}

      {frozen.length > 0 && (
        <section>
          <h2 className="mb-4 text-lg font-bold text-white">Frozen wallets</h2>
          <Card>
            <Table>
              <thead>
                <tr>
                  <Th>Player</Th>
                  <Th className="text-right">Available</Th>
                  <Th>Reason</Th>
                </tr>
              </thead>
              <tbody>
                {frozen.map((w) => (
                  <tr key={w.id}>
                    <Td className="font-medium text-white">
                      {w.user.profile?.displayName ?? w.user.email}
                    </Td>
                    <Td className="tnum text-right">{formatMoney(w.availableCents)}</Td>
                    <Td className="text-muted">{w.frozenReason ?? "—"}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        </section>
      )}

      <section>
        <h2 className="mb-4 text-lg font-bold text-white">Recent ledger transactions</h2>
        <Card>
          {recentTx.length === 0 ? (
            <EmptyState title="No transactions yet" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Type</Th>
                  <Th>Description</Th>
                  <Th className="text-right">Amount</Th>
                  <Th className="hidden text-right md:table-cell">Legs</Th>
                  <Th className="hidden lg:table-cell">Posted</Th>
                </tr>
              </thead>
              <tbody>
                {recentTx.map((tx) => {
                  const sum = tx.entries.reduce((a, e) => a + e.amountCents, 0n);
                  return (
                    <tr key={tx.id}>
                      <Td>
                        <Badge tone={tx.status === "REVERSED" ? "danger" : "muted"}>
                          {titleCase(tx.type)}
                        </Badge>
                      </Td>
                      <Td className="max-w-xs truncate text-white/80">{tx.description}</Td>
                      <Td className="tnum text-right font-bold text-white">
                        {formatMoney(tx.amountCents)}
                      </Td>
                      <Td className="tnum hidden text-right md:table-cell">
                        <span className={sum === 0n ? "text-muted" : "font-bold text-danger-400"}>
                          {tx.entries.length}
                          {sum !== 0n && ` (off by ${sum})`}
                        </span>
                      </Td>
                      <Td className="hidden text-muted lg:table-cell">
                        {formatDate(tx.postedAt, true)}
                      </Td>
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

const SYSTEM_ACCOUNT_COPY: Record<string, string> = {
  SYSTEM_PAYMENT_GATEWAY: "Funds received from and sent to the payment provider.",
  SYSTEM_PRIZE_POOL: "Captured entry fees, less rake. Source of every prize payout.",
  SYSTEM_PLATFORM_FEE: "Platform revenue. Rake on entries plus any withdrawal fees.",
  SYSTEM_PROMOTION: "Promotional credit and manual adjustments funded by the platform.",
  SYSTEM_PAYOUT_CLEARING: "Money that has left the platform to player payout destinations.",
};
