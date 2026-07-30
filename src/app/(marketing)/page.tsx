import Link from "next/link";
import { prisma } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { formatCompact } from "@/lib/utils";
import { Badge, ButtonLink, Card, SectionHeading } from "@/components/ui";
import { TrustLine } from "@/components/brand";
import { ChallengeCard, type ChallengeCardData } from "@/components/challenge-card";
import { parseObjectives } from "@/lib/challenges/objectives";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const [featured, games, stats] = await Promise.all([
    prisma.challenge.findMany({
      where: { status: "OPEN", deletedAt: null },
      include: { game: true },
      orderBy: [{ isFeatured: "desc" }, { prizeCents: "desc" }],
      take: 6,
    }),
    prisma.game.findMany({ where: { isActive: true }, orderBy: { sortOrder: "asc" } }),
    getHeadlineStats(),
  ]);

  return (
    <>
      {/* ------------------------------------------------------------- Hero */}
      <section className="relative overflow-hidden border-b border-white/[0.06]">
        <div className="pointer-events-none absolute inset-0 grid-bg opacity-40" aria-hidden />
        <div
          className="pointer-events-none absolute left-1/2 top-0 h-[420px] w-[900px] -translate-x-1/2 rounded-full bg-volt-400/[0.09] blur-[120px]"
          aria-hidden
        />

        <div className="relative mx-auto max-w-7xl px-4 pb-20 pt-16 sm:px-6 sm:pt-24 lg:px-8">
          <div className="mx-auto max-w-3xl text-center">
            <Badge tone="volt" className="mx-auto">
              Skill-based · Verified results · Real payouts
            </Badge>

            <h1 className="mt-6 text-4xl font-extrabold leading-[1.05] tracking-tight text-white sm:text-6xl lg:text-7xl text-balance">
              Get paid to play
              <span className="block text-volt-400">at your level.</span>
            </h1>

            <p className="mx-auto mt-6 max-w-xl text-lg leading-relaxed text-white/70 text-pretty">
              Podium reads your real match history, works out what a good game looks like{" "}
              <em className="not-italic text-white">for you</em>, and pays you when you beat it.
              No pros to out-frag. No lobby luck. Just your own ceiling.
            </p>

            <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <ButtonLink href="/signup" size="lg" className="w-full sm:w-auto">
                Create your account
              </ButtonLink>
              <ButtonLink href="/how-it-works" variant="secondary" size="lg" className="w-full sm:w-auto">
                See how it works
              </ButtonLink>
            </div>
            <TrustLine className="mt-5" />
          </div>

          <div className="mx-auto mt-16 grid max-w-4xl grid-cols-2 gap-3 sm:grid-cols-4">
            <HeroStat label="Paid out" value={formatMoney(stats.paidOut)} />
            <HeroStat label="Challenges settled" value={formatCompact(stats.settled)} />
            <HeroStat label="Players rated" value={formatCompact(stats.players)} />
            <HeroStat label="Avg. payout time" value="< 2 min" />
          </div>
        </div>
      </section>

      {/* -------------------------------------------------------- Core loop */}
      <section className="border-b border-white/[0.06] py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <SectionHeading
            eyebrow="The loop"
            title="Four steps, then you're playing for money"
            description="Everything between linking your account and money landing in your wallet is automated. The only manual step is the one where you play well."
          />

          <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {[
              {
                n: "01",
                title: "Link your game",
                body: "Connect Valorant, CS2, Warzone, Fortnite, Apex or League. We pull your verified match history — read-only, revocable any time.",
              },
              {
                n: "02",
                title: "Get your Skill Rating",
                body: "We analyse your last matches to build a per-title rating, a confidence score and a personal benchmark for every stat that matters.",
              },
              {
                n: "03",
                title: "Enter a challenge",
                body: "Every target is calculated from your own numbers. A Bronze player and a Diamond player chase different numbers for the same prize.",
              },
              {
                n: "04",
                title: "Play, verify, get paid",
                body: "Play your match as normal. We verify the result against publisher data and credit your wallet — usually before you're out of the lobby.",
              },
            ].map((step) => (
              <Card key={step.n} className="p-5">
                <span className="tnum text-2xl font-extrabold text-volt-400/30">{step.n}</span>
                <h3 className="mt-3 text-base font-bold text-white">{step.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted text-pretty">{step.body}</p>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* --------------------------------------------------- Live challenges */}
      {featured.length > 0 && (
        <section className="border-b border-white/[0.06] py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <SectionHeading
              eyebrow="Live now"
              title="Open challenges"
              description="Entry fees and prizes are shown up front. Targets are personalised the moment you enter."
              action={
                <ButtonLink href="/challenges" variant="secondary" size="sm">
                  Browse all
                </ButtonLink>
              }
            />
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {featured.map((c) => (
                <ChallengeCard
                  key={c.id}
                  href={`/challenges#${c.slug}`}
                  challenge={
                    {
                      id: c.id,
                      slug: c.slug,
                      title: c.title,
                      format: c.format,
                      status: c.status,
                      entryFeeCents: Number(c.entryFeeCents),
                      prizeCents: Number(c.prizeCents),
                      difficulty: c.difficulty,
                      maxEntrants: c.maxEntrants,
                      entrantCount: c.entrantCount,
                      expiresAt: c.expiresAt,
                      objectives: parseObjectives(c.objectives),
                      isFeatured: c.isFeatured,
                      game: { name: c.game.name, slug: c.game.slug, accentHex: c.game.accentHex },
                    } satisfies ChallengeCardData
                  }
                />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* -------------------------------------------------------- Why fair */}
      <section className="border-b border-white/[0.06] py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid items-center gap-12 lg:grid-cols-2">
            <div>
              <SectionHeading
                eyebrow="Why it's different"
                title="The target moves with you, not against you"
              />
              <div className="mt-8 space-y-5">
                {[
                  {
                    title: "Your benchmark is yours",
                    body: "Targets come from a rolling average of your own verified matches, damped by how confident we are in your rating. Nobody hands a new account an unwinnable number — or a free one.",
                  },
                  {
                    title: "Results are verified, not claimed",
                    body: "We read match data from the publisher. Screenshots are only ever supporting evidence, and anything that doesn't reconcile goes to a human reviewer before a cent moves.",
                  },
                  {
                    title: "Every cent is double-entry",
                    body: "Entry holds, prize credits, rake and payouts are all ledger transactions that balance to zero. Your wallet history is the ledger, not a summary of it.",
                  },
                  {
                    title: "You can see the maths",
                    body: "Every rating change comes with a plain-English breakdown: which stat moved, how far off your benchmark it was, and what that was worth.",
                  },
                ].map((item) => (
                  <div key={item.title} className="flex gap-4">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-volt-400" />
                    <div>
                      <h3 className="text-base font-semibold text-white">{item.title}</h3>
                      <p className="mt-1.5 text-sm leading-relaxed text-muted text-pretty">{item.body}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <RatingPreview />
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------ Games */}
      <section className="border-b border-white/[0.06] py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <SectionHeading
            eyebrow="Supported titles"
            title="Six games live, more in the pipeline"
            action={
              <ButtonLink href="/games" variant="secondary" size="sm">
                All games
              </ButtonLink>
            }
          />
          <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {games.map((game) => (
              <Link
                key={game.id}
                href={`/games#${game.slug}`}
                className="group relative overflow-hidden rounded-2xl border border-white/[0.07] bg-ink-900 p-5 transition-all hover:-translate-y-0.5 hover:border-white/15"
              >
                <div
                  className="absolute -right-10 -top-10 h-28 w-28 rounded-full opacity-20 blur-2xl transition-opacity group-hover:opacity-40"
                  style={{ backgroundColor: game.accentHex }}
                  aria-hidden
                />
                <div className="relative flex items-start justify-between gap-3">
                  <div>
                    <p className="text-2xs font-semibold uppercase tracking-wider text-muted">
                      {game.publisher}
                    </p>
                    <h3 className="mt-1.5 text-lg font-bold text-white">{game.name}</h3>
                  </div>
                  {game.isBeta && <Badge tone="surge">Beta</Badge>}
                </div>
                <p className="relative mt-2 text-sm text-muted text-pretty">{game.shortDesc}</p>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* -------------------------------------------------------------- CTA */}
      <section className="py-20">
        <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
          <div className="relative overflow-hidden rounded-3xl border border-volt-400/20 bg-ink-900 p-10 text-center sheen">
            <div className="relative">
              <h2 className="text-3xl font-extrabold tracking-tight text-white sm:text-4xl text-balance">
                Your next good game is worth something
              </h2>
              <p className="mx-auto mt-4 max-w-lg text-white/70 text-pretty">
                Free to join, free to link, and your first challenge is on us. Withdraw whenever
                your balance clears compliance.
              </p>
              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <ButtonLink href="/signup" size="lg" className="w-full sm:w-auto">
                  Get started free
                </ButtonLink>
                <ButtonLink href="/challenges" variant="secondary" size="lg" className="w-full sm:w-auto">
                  Browse challenges
                </ButtonLink>
              </div>
              <TrustLine className="mt-6" />
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

function HeroStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4 text-center">
      <p className="tnum text-xl font-bold text-white sm:text-2xl">{value}</p>
      <p className="mt-1 text-2xs uppercase tracking-wider text-muted">{label}</p>
    </div>
  );
}

/** Static illustration of the rating explainer — the product's signature screen. */
function RatingPreview() {
  return (
    <Card raised className="p-6">
      <div className="flex items-center justify-between">
        <div>
          <p className="label">Skill Rating · Valorant</p>
          <p className="tnum mt-1 text-4xl font-extrabold text-white">1,284</p>
        </div>
        <Badge tone="volt" dot>
          Platinum
        </Badge>
      </div>

      <div className="mt-5 space-y-2">
        <div className="flex justify-between text-xs text-muted">
          <span>Progress to Diamond</span>
          <span className="tnum">77%</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
          <div className="h-full w-[77%] rounded-full bg-volt-400" />
        </div>
      </div>

      <div className="mt-6 rounded-xl border border-volt-400/20 bg-volt-400/[0.05] p-4">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold text-white">Last match</span>
          <span className="tnum text-sm font-bold text-volt-300">+18</span>
        </div>
        <ul className="mt-3 space-y-2 text-sm text-white/70">
          <li className="flex justify-between gap-3">
            <span>Beat your K/D benchmark by 34% (1.82 vs 1.36)</span>
            <span className="tnum shrink-0 font-semibold text-volt-300">+11</span>
          </li>
          <li className="flex justify-between gap-3">
            <span>Damage 12% above benchmark (3,480 vs 3,100)</span>
            <span className="tnum shrink-0 font-semibold text-volt-300">+5</span>
          </li>
          <li className="flex justify-between gap-3">
            <span>Match won — worth 25% of your score</span>
            <span className="tnum shrink-0 font-semibold text-volt-300">+2</span>
          </li>
        </ul>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        {[
          { label: "Confidence", value: "0.86" },
          { label: "Matches", value: "47" },
          { label: "Form", value: "▲ 42" },
        ].map((s) => (
          <div key={s.label} className="rounded-lg bg-white/[0.03] py-2.5">
            <p className="tnum text-sm font-bold text-white">{s.value}</p>
            <p className="text-2xs uppercase tracking-wider text-muted">{s.label}</p>
          </div>
        ))}
      </div>
    </Card>
  );
}

async function getHeadlineStats() {
  const [paid, settled, players] = await Promise.all([
    prisma.ledgerTransaction.aggregate({
      where: { type: "PRIZE_PAYOUT", status: "POSTED" },
      _sum: { amountCents: true },
    }),
    prisma.challenge.count({ where: { status: "SETTLED" } }),
    prisma.skillRating.count(),
  ]);
  return {
    paidOut: paid._sum.amountCents ?? 0n,
    settled,
    players,
  };
}
