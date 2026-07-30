import type { Metadata } from "next";
import Link from "next/link";
import { Badge, ButtonLink, Card, SectionHeading } from "@/components/ui";

export const metadata: Metadata = {
  title: "FAQ",
  description: "Straight answers about Skill Rating, verification, payouts, fairness and compliance.",
};

type Faq = { q: string; a: React.ReactNode };

const SECTIONS: { title: string; items: Faq[] }[] = [
  {
    title: "The basics",
    items: [
      {
        q: "Is this gambling?",
        a: (
          <>
            No. Podium runs skill-based competitions: whether you win is determined by your measured
            performance in a match, verified against publisher data. There is no wager on an
            uncertain event and no element of chance in the outcome — you either hit the target or
            you don&apos;t. That said, availability, minimum age and entry limits still vary by
            market, and paid entry is switched off in any jurisdiction where it hasn&apos;t been
            cleared. See{" "}
            <Link href="/legal/compliance" className="text-volt-300 underline underline-offset-2">
              our compliance page
            </Link>{" "}
            for the specifics.
          </>
        ),
      },
      {
        q: "What does it cost to join?",
        a: "Nothing. Accounts, game linking and free challenges cost nothing. On paid challenges we take 10% of the entry pool at settlement — never from your prize, and never on the way out.",
      },
      {
        q: "How old do I have to be?",
        a: "18 in most markets, 19 or 21 in some regions. We check this at sign-up before an account is created, and apply your market's rule from your first session.",
      },
      {
        q: "Do I need to install anything?",
        a: "No client, no overlay, no anti-cheat driver. You play the game you were going to play; we read the result from your verified match history afterwards.",
      },
    ],
  },
  {
    title: "Skill Rating",
    items: [
      {
        q: "How is my rating calculated?",
        a: "Each verified match produces a performance score by comparing your stats against your own rolling benchmarks, weighted per title. That score runs through a Glicko-style update that also tracks uncertainty. Every change comes with a plain-English breakdown of which stats moved it and by how much.",
      },
      {
        q: "What is the confidence score?",
        a: "How much we trust your rating. It blends how tight the estimate is with how many matches we've seen. Low confidence means bigger rating swings and more conservative targets — and some high-value challenges require an established rating to enter.",
      },
      {
        q: "Can I game my rating by playing badly on purpose?",
        a: "Sandbagging to lower your benchmark then spiking is exactly what the risk engine watches for. Rapid rating climbs on new accounts, and results far outside your established range, both route to manual review before anything pays out.",
      },
      {
        q: "Does my rating carry across games?",
        a: "No. Ratings are per title, because the stats that define a good Valorant game and a good Warzone game aren't comparable. You'll have a separate rating, benchmark set and confidence score for each game you link.",
      },
    ],
  },
  {
    title: "Challenges & payouts",
    items: [
      {
        q: "How is my target set?",
        a: "For benchmark challenges, we take your rolling average for the relevant stat and apply the challenge's multiplier, damped by your confidence. Your target is frozen the moment you enter — it can't move while you play.",
      },
      {
        q: "Can I cancel after entering?",
        a: "Yes, any time before the challenge locks. Your entry fee returns to your available balance in full, with no fee.",
      },
      {
        q: "How fast do I get paid?",
        a: "Results from a trusted source that pass every automated check settle straight away — usually before you've left the lobby. Anything needing human review is typically resolved within 24 hours.",
      },
      {
        q: "What if my result can't be verified?",
        a: "The case goes to a reviewer with the discrepancies pre-computed, and you can upload supporting evidence. If a challenge can't be graded at all, every entry is refunded in full — we don't keep entry fees on challenges we couldn't settle.",
      },
      {
        q: "What happens if nobody wins?",
        a: "On benchmark challenges the prize simply isn't paid; the platform carries that variance, which is the point of a personalised target. Entry fees are still captured and the rake applies as disclosed.",
      },
    ],
  },
  {
    title: "Money & security",
    items: [
      {
        q: "Where is my money held?",
        a: "In an internal double-entry ledger, split across available, reserved and pending balances. Every movement posts as a balanced transaction, and a scheduled job re-derives all balances from raw entries to catch any drift.",
      },
      {
        q: "Why is my withdrawal on hold?",
        a: "Common reasons: identity verification outstanding above your market's threshold, an unverified email, a first withdrawal inside 24 hours of sign-up, an open risk case, or a match still being verified. The app tells you exactly which one and what clears it.",
      },
      {
        q: "What access do you get to my game account?",
        a: "Read-only access to match history, through the publisher's own authorisation flow. We can't play, spend, change settings or message anyone. Revoke it from your profile at any time — your rating history stays, the connection stops.",
      },
      {
        q: "Can I set limits on myself?",
        a: (
          <>
            Yes. Daily deposit limits, daily entry limits, session limits and self-exclusion are all
            in your account settings and take effect immediately.{" "}
            <Link href="/legal/responsible-play" className="text-volt-300 underline underline-offset-2">
              More on responsible play
            </Link>
            .
          </>
        ),
      },
    ],
  },
];

export default function FaqPage() {
  return (
    <>
      <section className="border-b border-white/[0.06] py-16">
        <div className="mx-auto max-w-3xl px-4 text-center sm:px-6">
          <Badge tone="volt" className="mx-auto">
            Questions
          </Badge>
          <h1 className="mt-6 text-4xl font-extrabold tracking-tight text-white sm:text-5xl text-balance">
            Everything you&apos;re about to ask
          </h1>
          <p className="mt-5 text-lg text-white/70 text-pretty">
            Including the awkward ones.
          </p>
        </div>
      </section>

      <section className="py-16">
        <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
          <div className="space-y-12">
            {SECTIONS.map((section) => (
              <div key={section.title}>
                <SectionHeading title={section.title} className="mb-6" />
                <div className="space-y-3">
                  {section.items.map((item) => (
                    <details
                      key={item.q}
                      className="group rounded-2xl border border-white/[0.07] bg-ink-900 open:border-white/15"
                    >
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 p-5 text-left">
                        <span className="font-semibold text-white">{item.q}</span>
                        <svg
                          viewBox="0 0 24 24"
                          className="h-5 w-5 shrink-0 text-muted transition-transform group-open:rotate-45"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                        >
                          <path d="M12 5v14M5 12h14" strokeLinecap="round" />
                        </svg>
                      </summary>
                      <div className="px-5 pb-5 text-sm leading-relaxed text-white/70 text-pretty">
                        {item.a}
                      </div>
                    </details>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <Card className="mt-14 p-6 text-center">
            <h2 className="text-lg font-bold text-white">Still stuck?</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-muted text-pretty">
              Support tickets get a first response within a few hours during working days, and
              faster for anything touching your balance.
            </p>
            <ButtonLink href="/support" variant="secondary" className="mt-5">
              Contact support
            </ButtonLink>
          </Card>
        </div>
      </section>
    </>
  );
}
