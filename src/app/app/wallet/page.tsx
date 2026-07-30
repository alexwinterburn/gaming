import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { getWallet, getTransactionHistory } from "@/lib/wallet/service";
import { getPaymentsProvider } from "@/lib/payments";
import { formatMoney } from "@/lib/money";
import { cn, formatDate, titleCase } from "@/lib/utils";
import { Alert, ButtonLink, Card, EmptyState, SectionHeading } from "@/components/ui";
import { DepositPanel } from "@/components/app/deposit-panel";

export const metadata: Metadata = { title: "Wallet" };
export const dynamic = "force-dynamic";

const TX_ICONS: Record<string, string> = {
  DEPOSIT: "↓",
  WITHDRAWAL: "↑",
  ENTRY_HOLD: "◈",
  ENTRY_CAPTURE: "◆",
  ENTRY_REFUND: "↺",
  PRIZE_PAYOUT: "★",
  PLATFORM_FEE: "%",
  PROMO_CREDIT: "+",
  ADJUSTMENT: "±",
  REVERSAL: "↩",
};

export default async function WalletPage() {
  const user = await requireUser();
  const [wallet, history] = await Promise.all([
    getWallet(user.id),
    getTransactionHistory(user.id, { limit: 40 }),
  ]);

  const provider = getPaymentsProvider();

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        title="Wallet"
        description="Every movement here is a double-entry ledger transaction. This is the ledger, not a summary of it."
      />

      {wallet.frozen && (
        <Alert tone="danger" title="Your wallet is on hold">
          {wallet.frozenReason ?? "We're reviewing your account. Support can explain what's needed."}
        </Alert>
      )}

      {/* ------------------------------------------------------- Balances */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card raised className="relative overflow-hidden p-5 sm:col-span-3">
          <div className="pointer-events-none absolute inset-0 bg-volt-sheen opacity-50" aria-hidden />
          <div className="relative flex flex-wrap items-end justify-between gap-6">
            <div>
              <p className="label">Available</p>
              <p className="tnum mt-2 text-4xl font-extrabold tracking-tight text-white sm:text-5xl">
                {formatMoney(wallet.availableCents)}
              </p>
              <p className="mt-1 text-sm text-muted">
                Total across all balances {formatMoney(wallet.totalCents)}
              </p>
            </div>
            <div className="flex gap-3">
              <ButtonLink href="/app/withdraw" variant="secondary">
                Withdraw
              </ButtonLink>
            </div>
          </div>
        </Card>

        <BalanceCard
          label="Reserved"
          value={formatMoney(wallet.reservedCents)}
          note="Held against live challenge entries. Still yours."
          tone="prize"
        />
        <BalanceCard
          label="Pending payout"
          value={formatMoney(wallet.pendingCents)}
          note="Committed to a withdrawal in progress."
          tone="surge"
        />
        <BalanceCard
          label="Lifetime winnings"
          value={formatMoney(wallet.lifetimeWinningsCents)}
          note="Total prizes credited to this account."
          tone="volt"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        {/* --------------------------------------------------- History */}
        <Card className="lg:order-1">
          <div className="flex items-center justify-between border-b border-white/[0.06] p-5">
            <h2 className="text-base font-bold text-white">Transaction history</h2>
            <span className="text-xs text-muted">{history.items.length} shown</span>
          </div>

          {history.items.length === 0 ? (
            <EmptyState
              icon={
                <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M3 8a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                </svg>
              }
              title="No transactions yet"
              description="Add funds to enter your first paid challenge, or start with a free one."
            />
          ) : (
            <ul className="divide-y divide-white/[0.04]">
              {history.items.map((tx) => {
                const positive = tx.signedCents > 0;
                const neutral = tx.signedCents === 0;
                return (
                  <li key={tx.id} className="flex items-center gap-4 p-4">
                    <span
                      className={cn(
                        "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold",
                        positive
                          ? "bg-volt-400/12 text-volt-300"
                          : neutral
                            ? "bg-white/[0.05] text-muted"
                            : "bg-white/[0.05] text-white/70",
                      )}
                      aria-hidden
                    >
                      {TX_ICONS[tx.type] ?? "•"}
                    </span>

                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-white">{tx.description}</p>
                      <p className="text-xs text-muted">
                        {titleCase(tx.type)} · {formatDate(tx.postedAt, true)}
                        {tx.status === "REVERSED" && (
                          <span className="ml-2 text-danger-400">reversed</span>
                        )}
                      </p>
                    </div>

                    <div className="text-right">
                      <p
                        className={cn(
                          "tnum text-sm font-bold",
                          positive ? "text-volt-300" : neutral ? "text-muted" : "text-white",
                        )}
                      >
                        {neutral
                          ? formatMoney(BigInt(tx.amountCents))
                          : formatMoney(BigInt(tx.signedCents), { signed: positive })}
                      </p>
                      {tx.entryId && (
                        <Link
                          href="/app/challenges?tab=history"
                          className="text-2xs text-muted hover:text-white"
                        >
                          view entry
                        </Link>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {/* ---------------------------------------------------- Deposit */}
        <div className="space-y-4 lg:order-2">
          <DepositPanel sandbox={provider.sandbox} />

          <Card className="p-5">
            <h3 className="text-sm font-bold text-white">How the balances work</h3>
            <dl className="mt-3 space-y-3 text-sm">
              {[
                ["Available", "Spendable and withdrawable right now."],
                ["Reserved", "Entry fees held on live challenges. Refunded in full if you withdraw before lock."],
                ["Pending", "In flight to your payout destination. Returns automatically if the payout fails."],
              ].map(([term, def]) => (
                <div key={term}>
                  <dt className="font-medium text-white/85">{term}</dt>
                  <dd className="text-xs text-muted text-pretty">{def}</dd>
                </div>
              ))}
            </dl>
            <Link
              href="/wallet"
              className="mt-4 inline-block text-sm text-volt-300 hover:underline"
            >
              Full fee breakdown →
            </Link>
          </Card>
        </div>
      </div>
    </div>
  );
}

function BalanceCard({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: string;
  note: string;
  tone: "prize" | "surge" | "volt";
}) {
  const colour = { prize: "text-prize-400", surge: "text-surge-400", volt: "text-volt-300" }[tone];
  return (
    <Card className="p-4">
      <p className="label">{label}</p>
      <p className={cn("tnum mt-2 text-2xl font-bold", colour)}>{value}</p>
      <p className="mt-1 text-xs text-muted text-pretty">{note}</p>
    </Card>
  );
}
