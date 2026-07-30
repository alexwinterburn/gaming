import Link from "next/link";
import { Logo } from "@/components/brand";

const GROUPS: { title: string; links: { href: string; label: string }[] }[] = [
  {
    title: "Product",
    links: [
      { href: "/how-it-works", label: "How it works" },
      { href: "/games", label: "Supported games" },
      { href: "/challenges", label: "Challenges" },
      { href: "/leaderboard", label: "Leaderboard" },
      { href: "/wallet", label: "Wallet & fees" },
    ],
  },
  {
    title: "Company",
    links: [
      { href: "/partners", label: "Partner program" },
      { href: "/faq", label: "FAQ" },
      { href: "/support", label: "Support" },
    ],
  },
  {
    title: "Legal",
    links: [
      { href: "/legal/terms", label: "Terms of service" },
      { href: "/legal/privacy", label: "Privacy policy" },
      { href: "/legal/responsible-play", label: "Responsible play" },
      { href: "/legal/compliance", label: "Compliance" },
    ],
  },
];

export function MarketingFooter() {
  return (
    <footer className="border-t border-white/[0.06] bg-ink-950">
      <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="grid gap-10 lg:grid-cols-[1.4fr_2fr]">
          <div>
            <Logo />
            <p className="mt-4 max-w-sm text-sm text-muted text-pretty">
              Skill-based challenges built around your own verified performance. No lobbies you
              can&apos;t win, no leaderboard you&apos;ll never top — just your game, measured
              honestly, and paid out fast.
            </p>
            <div className="mt-6 flex flex-wrap gap-2">
              <StoreBadge label="App Store" sub="Download on the" />
              <StoreBadge label="Google Play" sub="Get it on" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3">
            {GROUPS.map((group) => (
              <div key={group.title}>
                <p className="label mb-3">{group.title}</p>
                <ul className="space-y-2.5">
                  {group.links.map((link) => (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        className="text-sm text-white/60 transition-colors hover:text-white"
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-12 border-t border-white/[0.06] pt-8">
          <p className="max-w-4xl text-xs leading-relaxed text-muted-soft">
            Podium operates skill-based competitions. Outcomes are determined by measured player
            performance against verified match data — not by chance. Availability, minimum age and
            entry limits vary by jurisdiction, and paid entry is disabled in markets where it has
            not been cleared. You must be 18 or over (19 or 21 in some regions) to enter a paid
            challenge. If competing stops being fun, use the deposit limits, session limits and
            self-exclusion tools in your account settings.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
            <p className="text-xs text-muted-soft">
              © {new Date().getFullYear()} Podium. All rights reserved.
            </p>
            <div className="flex items-center gap-4 text-xs text-muted-soft">
              <span className="rounded border border-white/10 px-2 py-1 font-semibold">18+</span>
              <Link href="/legal/responsible-play" className="hover:text-white">
                Play responsibly
              </Link>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}

function StoreBadge({ label, sub }: { label: string; sub: string }) {
  return (
    <span className="inline-flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2">
      <svg viewBox="0 0 24 24" className="h-5 w-5 text-white/70" fill="currentColor">
        <path d="M12 2l2.5 5.5L20 8l-4 4 1 6-5-2.8L7 18l1-6-4-4 5.5-.5L12 2z" />
      </svg>
      <span className="leading-tight">
        <span className="block text-[10px] text-muted-soft">{sub}</span>
        <span className="block text-xs font-semibold text-white/85">{label}</span>
      </span>
    </span>
  );
}
