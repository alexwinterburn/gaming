import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Podium — get paid to play at your level",
    template: "%s · Podium",
  },
  description:
    "Podium is a skill-based gaming rewards platform. Link your account, get a Skill Rating, and win cash by beating targets set from your own verified performance.",
  applicationName: "Podium",
  keywords: ["esports", "skill-based", "gaming rewards", "challenges", "competitive gaming"],
  openGraph: {
    title: "Podium — get paid to play at your level",
    description:
      "Personalised challenges, verified results, real payouts. Compete against your own benchmark, not a leaderboard you'll never top.",
    type: "website",
    siteName: "Podium",
  },
  twitter: { card: "summary_large_image" },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: "#07080B",
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-dvh bg-ink-950">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-volt-400 focus:px-4 focus:py-2 focus:font-semibold focus:text-ink-950"
        >
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
