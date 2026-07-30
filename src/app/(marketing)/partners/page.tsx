import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { Avatar, Badge, ButtonLink, Card, SectionHeading, Stat } from "@/components/ui";
import { formatCompact } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Partner program",
  description:
    "Revenue share, campaign pages and a real dashboard for creators, streamers and community leaders.",
};

export const dynamic = "force-dynamic";

const TIERS = [
  {
    name: "Community",
    audience: "Any size",
    share: "5%",
    perks: ["Unique referral link", "Partner dashboard", "Community campaign page"],
  },
  {
    name: "Creator",
    audience: "1k+ following",
    share: "10%",
    perks: [
      "Everything in Community",
      "Custom challenge co-branding",
      "Early access to new titles",
      "Signup bonus per converted referral",
    ],
    featured: true,
  },
  {
    name: "Affiliate",
    audience: "Negotiated",
    share: "Up to 20%",
    perks: [
      "Everything in Creator",
      "Dedicated partner manager",
      "Custom prize pools",
      "Co-marketing budget",
    ],
  },
];

export default async function PartnersPage() {
  const partners = await prisma.partner.findMany({
    where: { status: "APPROVED" },
    include: { user: { select: { profile: { select: { avatarUrl: true } } } } },
    orderBy: { audienceSize: "desc" },
    take: 6,
  });

  return (
    <>
      <section className="relative overflow-hidden border-b border-white/[0.06] py-16 sm:py-20">
        <div className="pointer-events-none absolute inset-0 grid-bg opacity-30" aria-hidden />
        <div
          className="pointer-events-none absolute left-1/2 top-0 h-80 w-[700px] -translate-x-1/2 rounded-full bg-surge-500/[0.08] blur-[110px]"
          aria-hidden
        />
        <div className="relative mx-auto max-w-3xl px-4 text-center sm:px-6">
          <Badge tone="surge" className="mx-auto">
            Partner program
          </Badge>
          <h1 className="mt-6 text-4xl font-extrabold tracking-tight text-white sm:text-5xl text-balance">
            Your community plays anyway. Get paid when they do.
          </h1>
          <p className="mt-5 text-lg text-white/70 text-pretty">
            Share your link, earn a cut of the platform fee on every entry your audience makes —
            for as long as they play. Attribution is first-touch and permanent, so nobody steals
            your referrals with a last-click cookie.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <ButtonLink href="/signup?intent=partner" size="lg">
              Apply to partner
            </ButtonLink>
            <ButtonLink href="#tiers" variant="secondary" size="lg">
              See the tiers
            </ButtonLink>
          </div>
        </div>
      </section>

      <section className="border-b border-white/[0.06] py-14">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label="Revenue share" value="Up to 20%" sub="of platform fee, for life" tone="volt" />
            <Stat label="Attribution" value="First touch" sub="permanent, never reassigned" />
            <Stat label="Payout" value="To your wallet" sub="withdraw like any balance" />
          </div>
        </div>
      </section>

      <section id="tiers" className="border-b border-white/[0.06] py-16 scroll-mt-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <SectionHeading
            eyebrow="Tiers"
            title="Start where you are, move up as you grow"
            description="Everyone gets a dashboard and a link. Tier decides your share and how much we build with you."
          />

          <div className="mt-10 grid gap-4 lg:grid-cols-3">
            {TIERS.map((tier) => (
              <Card
                key={tier.name}
                className={tier.featured ? "relative border-volt-400/30 p-6" : "p-6"}
              >
                {tier.featured && (
                  <Badge tone="volt" className="absolute -top-3 left-6">
                    Most partners
                  </Badge>
                )}
                <h3 className="text-xl font-bold text-white">{tier.name}</h3>
                <p className="mt-1 text-sm text-muted">{tier.audience}</p>
                <p className="tnum mt-5 text-4xl font-extrabold text-volt-300">{tier.share}</p>
                <p className="text-xs text-muted">of platform fee on referred entries</p>
                <ul className="mt-6 space-y-2.5">
                  {tier.perks.map((perk) => (
                    <li key={perk} className="flex gap-2.5 text-sm text-white/75">
                      <svg
                        viewBox="0 0 24 24"
                        className="mt-0.5 h-4 w-4 shrink-0 text-volt-400"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                      >
                        <path d="M20 6L9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      {perk}
                    </li>
                  ))}
                </ul>
              </Card>
            ))}
          </div>
        </div>
      </section>

      <section className="border-b border-white/[0.06] py-16">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <SectionHeading
            eyebrow="How it works"
            title="Four steps from application to first payout"
          />
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { n: "01", t: "Apply", b: "Tell us where your community lives. We review every application by hand." },
              { n: "02", t: "Get approved", b: "You get a unique code, a campaign page, and a dashboard with live numbers." },
              { n: "03", t: "Share", b: "Link in bio, stream overlay, Discord — anywhere your audience already is." },
              { n: "04", t: "Earn", b: "Your share posts to your wallet as your referrals play. Withdraw like any balance." },
            ].map((s) => (
              <Card key={s.n} className="p-5">
                <span className="tnum text-2xl font-extrabold text-surge-500/30">{s.n}</span>
                <h3 className="mt-3 font-bold text-white">{s.t}</h3>
                <p className="mt-1.5 text-sm text-muted text-pretty">{s.b}</p>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {partners.length > 0 && (
        <section className="border-b border-white/[0.06] py-16">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <SectionHeading eyebrow="Community" title="Partners running campaigns" />
            <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {partners.map((p) => (
                <Card key={p.id} className="flex items-center gap-4 p-5">
                  <Avatar name={p.displayName} src={p.user.profile?.avatarUrl} size="lg" />
                  <div className="min-w-0">
                    <p className="truncate font-bold text-white">{p.displayName}</p>
                    <p className="truncate text-sm text-muted">@{p.handle}</p>
                    <p className="mt-1 text-xs text-muted-soft">
                      {formatCompact(p.audienceSize)} following · {p.tier.toLowerCase()}
                    </p>
                  </div>
                </Card>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="py-16">
        <div className="mx-auto max-w-3xl px-4 text-center sm:px-6">
          <h2 className="text-3xl font-extrabold tracking-tight text-white text-balance">
            Apply in two minutes
          </h2>
          <p className="mt-3 text-white/70 text-pretty">
            We review applications weekly. No minimum following for the Community tier — if you have
            people who play, you qualify.
          </p>
          <ButtonLink href="/signup?intent=partner" size="lg" className="mt-7">
            Start your application
          </ButtonLink>
        </div>
      </section>
    </>
  );
}
