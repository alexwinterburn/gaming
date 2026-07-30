import type { Metadata } from "next";
import { Badge, ButtonLink, Card, SectionHeading, Alert } from "@/components/ui";
import { TrustLine } from "@/components/brand";

export const metadata: Metadata = {
  title: "How it works",
  description:
    "How Podium turns your verified match history into a personal benchmark, and how challenge payouts are calculated and verified.",
};

const STEPS = [
  {
    n: "01",
    title: "Verify who you are and where you are",
    body: "We check age and jurisdiction at sign-up, before an account exists. Rules differ by market — minimum age, whether paid entry is available, and when identity verification kicks in — so we apply your market's rules from your first session.",
    detail: "Takes about 60 seconds. Identity verification is only required at higher withdrawal thresholds or where your market mandates it upfront.",
  },
  {
    n: "02",
    title: "Link a game account",
    body: "Connect through the publisher's own login, or verify by handle. We request read-only access to match history — never anything that can act on your account — and you can revoke it from your profile at any time.",
    detail: "One game account per title, one Podium account per game account. That constraint is what stops the same match being submitted twice.",
  },
  {
    n: "03",
    title: "We build your Skill Rating",
    body: "We pull your recent matches and compute a per-title rating, a confidence score, and a rolling benchmark for every stat that title reports. Confidence starts low and rises as we see more of your play.",
    detail: "Low confidence means bigger rating swings and more conservative targets. After roughly a dozen matches your rating is considered established.",
  },
  {
    n: "04",
    title: "Pick a challenge",
    body: "Every challenge shows its entry fee, prize and objectives up front. Benchmark challenges convert a multiplier into a concrete number using your history — so you see exactly what you need to hit before you pay anything.",
    detail: "Your target is frozen at the moment you enter. It cannot move underneath you while you play.",
  },
  {
    n: "05",
    title: "Your entry fee is held, not spent",
    body: "Entering moves your entry fee from available to reserved. It is still your money. Withdraw from the challenge before it locks and you get every cent back, no fee.",
    detail: "The fee is only captured at settlement, when the challenge is graded.",
  },
  {
    n: "06",
    title: "Play your match normally",
    body: "No client to install, no overlay, no lobby to join. Play the game you were going to play anyway. We watch for the match to appear in your verified history.",
    detail: "Custom games, private lobbies and modified clients are excluded — those matches can't be independently verified.",
  },
  {
    n: "07",
    title: "The result gets verified",
    body: "We reconcile what happened against publisher data and a set of deterministic checks: was the account linked, was the match inside the window, do the stats reconcile, is the performance plausible against your own history.",
    detail: "Trusted-source results that pass every check settle automatically. Anything else goes to a human reviewer, usually within 24 hours.",
  },
  {
    n: "08",
    title: "Winnings hit your wallet",
    body: "Prizes are credited as ledger transactions the moment settlement completes. Your balance updates immediately and the transaction shows in your history with the entry it came from.",
    detail: "Withdrawals are subject to compliance checks — account age, email verification, identity verification above threshold, and no open risk cases.",
  },
];

export default function HowItWorksPage() {
  return (
    <>
      <section className="relative overflow-hidden border-b border-white/[0.06] py-16 sm:py-20">
        <div className="pointer-events-none absolute inset-0 grid-bg opacity-30" aria-hidden />
        <div className="relative mx-auto max-w-3xl px-4 text-center sm:px-6">
          <Badge tone="volt" className="mx-auto">
            End to end
          </Badge>
          <h1 className="mt-6 text-4xl font-extrabold tracking-tight text-white sm:text-5xl text-balance">
            From link to payout, explained properly
          </h1>
          <p className="mt-5 text-lg text-white/70 text-pretty">
            No hand-waving. Here is every step between creating an account and money arriving,
            including the parts where we say no.
          </p>
        </div>
      </section>

      <section className="py-16">
        <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
          <ol className="space-y-4">
            {STEPS.map((step) => (
              <li key={step.n}>
                <Card className="p-6">
                  <div className="flex gap-5">
                    <span className="tnum shrink-0 text-2xl font-extrabold text-volt-400/30">
                      {step.n}
                    </span>
                    <div className="min-w-0">
                      <h2 className="text-lg font-bold text-white">{step.title}</h2>
                      <p className="mt-2 text-sm leading-relaxed text-white/70 text-pretty">
                        {step.body}
                      </p>
                      <p className="mt-3 border-l-2 border-volt-400/30 pl-3 text-sm text-muted text-pretty">
                        {step.detail}
                      </p>
                    </div>
                  </div>
                </Card>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="border-t border-white/[0.06] py-16">
        <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
          <SectionHeading
            eyebrow="The maths"
            title="How a benchmark target is calculated"
            description="A worked example, because 'personalised' should mean something specific."
          />

          <Card className="mt-8 p-6">
            <div className="space-y-5 text-sm">
              <Row
                label="Your rolling K/D benchmark"
                value="1.36"
                note="Exponential moving average over your verified matches, weighted toward recent play."
              />
              <Row
                label="Challenge multiplier"
                value="1.15×"
                note="The challenge asks you to beat your benchmark by 15%."
              />
              <Row
                label="Your rating confidence"
                value="0.86"
                note="High confidence — we've seen enough of your play to trust the benchmark."
              />
              <Row
                label="Confidence damping"
                value="1 + 0.15 × (0.55 + 0.45 × 0.86) = 1.140"
                note="Targets are pulled toward your average when we're less certain, in both directions."
              />
              <div className="rounded-xl border border-volt-400/25 bg-volt-400/[0.06] p-4">
                <div className="flex items-baseline justify-between gap-4">
                  <span className="font-semibold text-white">Your target</span>
                  <span className="tnum text-2xl font-extrabold text-volt-300">1.55 K/D</span>
                </div>
                <p className="mt-2 text-xs text-white/60">
                  A player with a 0.9 K/D benchmark and the same confidence would be chasing 1.03 in
                  the same challenge, for the same prize.
                </p>
              </div>
            </div>
          </Card>

          <Alert tone="prize" title="Where we say no" className="mt-6">
            <ul className="mt-2 space-y-1.5 text-sm">
              <li>· Not enough verified history to set a fair target — play a few more matches first.</li>
              <li>· Match played outside the challenge window, or in an unverifiable mode.</li>
              <li>· Stats that don&apos;t reconcile with publisher data.</li>
              <li>· Performance far outside your own established range — that gets reviewed, not auto-paid.</li>
              <li>· Open risk cases on the account — play and withdrawals pause until resolved.</li>
            </ul>
          </Alert>
        </div>
      </section>

      <section className="border-t border-white/[0.06] py-16">
        <div className="mx-auto max-w-3xl px-4 text-center sm:px-6">
          <h2 className="text-3xl font-extrabold tracking-tight text-white text-balance">
            Ready to see your rating?
          </h2>
          <p className="mt-3 text-white/70">
            Linking a game takes a minute, and your rating is ready before you finish reading this page.
          </p>
          <div className="mt-7 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <ButtonLink href="/signup" size="lg">
              Create your account
            </ButtonLink>
            <ButtonLink href="/games" variant="secondary" size="lg">
              See supported games
            </ButtonLink>
          </div>
          <TrustLine className="mt-5" />
        </div>
      </section>
    </>
  );
}

function Row({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="border-b border-white/[0.06] pb-4 last:border-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-white/80">{label}</span>
        <span className="tnum font-bold text-white">{value}</span>
      </div>
      <p className="mt-1 text-xs text-muted text-pretty">{note}</p>
    </div>
  );
}
