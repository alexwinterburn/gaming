import type { Metadata } from "next";
import { Alert, Badge, ButtonLink, Card, SectionHeading, Table, Td, Th } from "@/components/ui";

export const metadata: Metadata = {
  title: "Wallet & fees",
  description:
    "How the Podium wallet works, what we charge, and how withdrawals are reviewed and paid.",
};

const FEES = [
  { item: "Creating an account", fee: "Free", note: "No subscription, ever." },
  { item: "Linking a game account", fee: "Free", note: "Unlimited titles." },
  { item: "Wallet top-up", fee: "Free", note: "Card and bank transfer. Your bank's FX rate may apply." },
  { item: "Entering a free challenge", fee: "Free", note: "Prizes on free challenges are funded by us." },
  {
    item: "Platform fee on paid entries",
    fee: "10%",
    note: "Taken from the entry pool at settlement, never from your prize. Shown on every challenge before you enter.",
  },
  { item: "Winning a challenge", fee: "Free", note: "Prizes are credited in full." },
  { item: "Withdrawing", fee: "Free", note: "No withdrawal fee. Your bank may charge for international transfers." },
  { item: "Inactivity", fee: "Free", note: "We don't charge dormancy fees." },
];

const BALANCES = [
  {
    name: "Available",
    tone: "volt" as const,
    body: "Money you can spend or withdraw right now. Deposits and prizes land here.",
  },
  {
    name: "Reserved",
    tone: "prize" as const,
    body: "Entry fees held against challenges you've entered but that haven't settled. Still yours — withdraw from the challenge before it locks and it returns in full.",
  },
  {
    name: "Pending",
    tone: "surge" as const,
    body: "Money committed to a withdrawal that hasn't cleared yet. Not spendable, not gone.",
  },
];

export default function WalletInfoPage() {
  return (
    <>
      <section className="relative overflow-hidden border-b border-white/[0.06] py-16">
        <div className="pointer-events-none absolute inset-0 grid-bg opacity-30" aria-hidden />
        <div className="relative mx-auto max-w-3xl px-4 text-center sm:px-6">
          <Badge tone="volt" className="mx-auto">
            No hidden fees
          </Badge>
          <h1 className="mt-6 text-4xl font-extrabold tracking-tight text-white sm:text-5xl text-balance">
            One fee, and you see it before you pay it
          </h1>
          <p className="mt-5 text-lg text-white/70 text-pretty">
            We take 10% of the entry pool on paid challenges. That&apos;s the business model. Nothing
            comes out of your prize, and nothing is deducted on the way out.
          </p>
        </div>
      </section>

      <section className="py-16">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <SectionHeading eyebrow="Fees" title="What you're charged" />

          <Card className="mt-8">
            <Table>
              <thead>
                <tr>
                  <Th>What</Th>
                  <Th className="w-24">Fee</Th>
                  <Th className="hidden sm:table-cell">Detail</Th>
                </tr>
              </thead>
              <tbody>
                {FEES.map((row) => (
                  <tr key={row.item}>
                    <Td className="font-medium text-white">{row.item}</Td>
                    <Td>
                      <span
                        className={
                          row.fee === "Free" ? "font-bold text-volt-300" : "tnum font-bold text-white"
                        }
                      >
                        {row.fee}
                      </span>
                    </Td>
                    <Td className="hidden text-muted sm:table-cell">{row.note}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>

          <SectionHeading
            className="mt-16"
            eyebrow="Balances"
            title="Three balances, one ledger"
            description="Your wallet isn't a single number. Splitting it is what makes it possible to guarantee that money committed to a challenge can't also be spent somewhere else."
          />

          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {BALANCES.map((b) => (
              <Card key={b.name} className="p-5">
                <Badge tone={b.tone}>{b.name}</Badge>
                <p className="mt-3 text-sm leading-relaxed text-white/70 text-pretty">{b.body}</p>
              </Card>
            ))}
          </div>

          <Card className="mt-6 p-6">
            <h3 className="text-base font-bold text-white">Double-entry, not a running total</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted text-pretty">
              Every movement on Podium is a balanced ledger transaction: entry holds, prize credits,
              the platform fee, refunds and payouts all post as paired entries that sum to zero. Your
              transaction history is that ledger, filtered to your accounts — not a separate log that
              could drift from it. A scheduled job re-derives every balance from raw entries and
              alerts if a single cent is unaccounted for.
            </p>
          </Card>

          <SectionHeading
            className="mt-16"
            eyebrow="Withdrawals"
            title="Getting your money out"
          />

          <div className="mt-8 space-y-4">
            {[
              {
                title: "Request",
                body: "Minimum $10. The full amount moves from available to pending immediately, so it can't be double-spent while the payout is in flight.",
              },
              {
                title: "Compliance check",
                body: "We check account age, email verification, identity verification against your market's threshold, and whether any risk cases are open. If something needs attention, your request waits for you rather than being rejected.",
              },
              {
                title: "Review",
                body: "Most requests clear automatically. Higher-value or higher-risk requests go to a reviewer with the full check list attached, and every decision is written to an audit log.",
              },
              {
                title: "Payout",
                body: "Sent to your chosen destination. If a payout fails at the provider, the full amount returns to your available balance automatically and you're notified.",
              },
            ].map((step, i) => (
              <Card key={step.title} className="flex gap-5 p-5">
                <span className="tnum shrink-0 text-xl font-extrabold text-volt-400/30">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <div>
                  <h3 className="font-bold text-white">{step.title}</h3>
                  <p className="mt-1.5 text-sm text-muted text-pretty">{step.body}</p>
                </div>
              </Card>
            ))}
          </div>

          <Alert tone="prize" title="Why a withdrawal might be held" className="mt-6">
            <p className="mt-1 text-pretty">
              Identity verification outstanding above your market&apos;s threshold, an open risk case,
              an unverified email, a first withdrawal inside 24 hours of sign-up, or a match result
              still awaiting verification. Each of these is shown to you explicitly in the app with
              what&apos;s needed to clear it — we don&apos;t hold money without telling you why.
            </p>
          </Alert>

          <div className="mt-12 text-center">
            <ButtonLink href="/signup" size="lg">
              Open your wallet
            </ButtonLink>
          </div>
        </div>
      </section>
    </>
  );
}
