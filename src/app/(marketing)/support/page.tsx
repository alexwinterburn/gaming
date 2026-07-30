import type { Metadata } from "next";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth/session";
import { Alert, Badge, ButtonLink, Card, SectionHeading } from "@/components/ui";
import { SupportTicketForm } from "@/components/support-form";

export const metadata: Metadata = {
  title: "Support",
  description: "Get help with your account, a payout, a challenge result or a verification decision.",
};

const TOPICS = [
  {
    title: "My withdrawal is on hold",
    body: "Open your wallet — the exact blocking check and what clears it is shown on the request itself.",
    href: "/app/withdraw",
    cta: "Check status",
  },
  {
    title: "My result wasn't counted",
    body: "Open the challenge to see the verification decision and the checks behind it. You can attach evidence to any case still under review.",
    href: "/app/challenges",
    cta: "View entries",
  },
  {
    title: "My rating looks wrong",
    body: "Every rating change has a written breakdown showing which stats moved it. Check the explanation before raising a ticket.",
    href: "/app/dashboard",
    cta: "Open dashboard",
  },
  {
    title: "I want to set limits",
    body: "Deposit limits, entry limits, session reminders and self-exclusion are all in your profile and take effect immediately.",
    href: "/app/profile",
    cta: "Open settings",
  },
];

export default async function SupportPage() {
  const user = await getCurrentUser();

  return (
    <>
      <section className="border-b border-white/[0.06] py-16">
        <div className="mx-auto max-w-3xl px-4 text-center sm:px-6">
          <Badge tone="volt" className="mx-auto">
            Support
          </Badge>
          <h1 className="mt-6 text-4xl font-extrabold tracking-tight text-white sm:text-5xl text-balance">
            We answer, and we tell you why
          </h1>
          <p className="mt-5 text-lg text-white/70 text-pretty">
            First response within a few hours on working days. Anything touching your balance jumps
            the queue.
          </p>
        </div>
      </section>

      <section className="py-14">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <SectionHeading
            eyebrow="Quickest route"
            title="Answer it yourself in one click"
            description="Most tickets we get are already answered inside the app."
          />

          <div className="mt-8 grid gap-3 sm:grid-cols-2">
            {TOPICS.map((topic) => (
              <Card key={topic.title} className="flex flex-col p-5">
                <h3 className="font-bold text-white">{topic.title}</h3>
                <p className="mt-1.5 flex-1 text-sm text-muted text-pretty">{topic.body}</p>
                <ButtonLink href={topic.href} variant="secondary" size="sm" className="mt-4 self-start">
                  {topic.cta}
                </ButtonLink>
              </Card>
            ))}
          </div>

          <div className="mt-14 grid gap-6 lg:grid-cols-[1.5fr_1fr]">
            <div>
              <SectionHeading title="Raise a ticket" className="mb-6" />
              {user ? (
                <SupportTicketForm />
              ) : (
                <Card className="p-6">
                  <Alert tone="neutral" title="Sign in to raise a ticket">
                    Tickets are attached to your account so we can see your entries, wallet history
                    and verification cases without asking you to paste screenshots.
                  </Alert>
                  <div className="mt-5 flex gap-3">
                    <ButtonLink href="/login?next=/support">Log in</ButtonLink>
                    <ButtonLink href="/signup" variant="secondary">
                      Create account
                    </ButtonLink>
                  </div>
                </Card>
              )}
            </div>

            <div className="space-y-4">
              <Card className="p-5">
                <h3 className="font-bold text-white">Response times</h3>
                <dl className="mt-4 space-y-3 text-sm">
                  {[
                    ["Balance or payout", "Within 4 hours"],
                    ["Verification dispute", "Within 24 hours"],
                    ["Account access", "Within 12 hours"],
                    ["Everything else", "Within 2 working days"],
                  ].map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-4">
                      <dt className="text-muted">{k}</dt>
                      <dd className="font-medium text-white">{v}</dd>
                    </div>
                  ))}
                </dl>
              </Card>

              <Card className="p-5">
                <h3 className="font-bold text-white">Before you write</h3>
                <p className="mt-2 text-sm text-muted text-pretty">
                  Including the challenge ID or transaction ID gets you a real answer on the first
                  reply instead of a request for more detail.
                </p>
              </Card>

              <Card className="p-5">
                <h3 className="font-bold text-white">Struggling with play?</h3>
                <p className="mt-2 text-sm text-muted text-pretty">
                  Ask us to pause paid play on your account and we&apos;ll action it the same day, no
                  questions asked.
                </p>
                <Link
                  href="/legal/responsible-play"
                  className="mt-3 inline-block text-sm text-volt-300 underline underline-offset-2"
                >
                  Responsible play tools
                </Link>
              </Card>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
