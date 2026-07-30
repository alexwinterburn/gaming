"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Logo } from "@/components/brand";
import { Avatar } from "@/components/ui";
import { api } from "@/lib/client/api";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

/**
 * Player app chrome.
 *
 * Mobile-first: a bottom tab bar on small screens (thumb-reachable, five slots
 * max) and a sidebar from lg up. The balance pill is persistent on both,
 * because "what can I spend" is the question players ask most.
 */

export type ShellUser = {
  displayName: string;
  avatarUrl: string | null;
  email: string;
  role: string;
  status: string;
};

const NAV = [
  { href: "/app/dashboard", label: "Home", icon: IconHome },
  { href: "/app/challenges", label: "Challenges", icon: IconTarget },
  { href: "/app/wallet", label: "Wallet", icon: IconWallet },
  { href: "/app/link-games", label: "Games", icon: IconController },
  { href: "/app/profile", label: "Profile", icon: IconUser },
];

const SIDEBAR_EXTRA = [
  { href: "/app/notifications", label: "Notifications", icon: IconBell },
  { href: "/app/withdraw", label: "Withdraw", icon: IconArrowUp },
];

export function AppShell({
  user,
  availableCents,
  unreadCount,
  isStaff,
  children,
}: {
  user: ShellUser;
  availableCents: number;
  unreadCount: number;
  isStaff: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    setSigningOut(true);
    await api.post("/api/auth/logout").catch(() => {});
    window.location.href = "/";
  }

  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <div className="min-h-dvh lg:flex">
      {/* ------------------------------------------------------- Sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-white/[0.06] bg-ink-900/60 p-4 lg:flex">
        <div className="px-2 py-2">
          <Logo />
        </div>

        <nav className="mt-6 flex-1 space-y-1">
          {[...NAV, ...SIDEBAR_EXTRA].map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors",
                isActive(item.href)
                  ? "bg-volt-400/10 text-volt-300"
                  : "text-white/60 hover:bg-white/[0.05] hover:text-white",
              )}
            >
              <item.icon className="h-5 w-5 shrink-0" />
              <span className="flex-1">{item.label}</span>
              {item.href === "/app/notifications" && unreadCount > 0 && (
                <span className="tnum flex h-5 min-w-5 items-center justify-center rounded-full bg-volt-400 px-1.5 text-2xs font-bold text-ink-950">
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              )}
            </Link>
          ))}

          {isStaff && (
            <Link
              href="/admin"
              className="mt-4 flex items-center gap-3 rounded-xl border border-surge-500/25 bg-surge-500/[0.07] px-3 py-2.5 text-sm font-medium text-surge-400 transition-colors hover:bg-surge-500/[0.12]"
            >
              <IconShield className="h-5 w-5 shrink-0" />
              Admin console
            </Link>
          )}
        </nav>

        <div className="space-y-3 border-t border-white/[0.06] pt-4">
          <Link
            href="/app/wallet"
            className="block rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 transition-colors hover:border-white/15"
          >
            <p className="label">Available</p>
            <p className="tnum mt-1 text-xl font-bold text-white">
              {formatMoney(BigInt(availableCents))}
            </p>
          </Link>

          <div className="flex items-center gap-3 px-1">
            <Avatar name={user.displayName} src={user.avatarUrl} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-white">{user.displayName}</p>
              <p className="truncate text-xs text-muted">{user.email}</p>
            </div>
            <button
              type="button"
              onClick={signOut}
              disabled={signingOut}
              aria-label="Sign out"
              className="rounded-lg p-1.5 text-muted transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <IconLogout className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* ------------------------------------------------------- Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-white/[0.06] bg-ink-950/90 px-4 backdrop-blur-xl lg:hidden">
          <Logo compact />
          <div className="flex items-center gap-2">
            <Link
              href="/app/wallet"
              className="tnum rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-sm font-bold text-white"
            >
              {formatMoney(BigInt(availableCents))}
            </Link>
            <Link
              href="/app/notifications"
              aria-label={`Notifications${unreadCount > 0 ? `, ${unreadCount} unread` : ""}`}
              className="relative rounded-lg p-2 text-white/70 hover:bg-white/[0.06]"
            >
              <IconBell className="h-5 w-5" />
              {unreadCount > 0 && (
                <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-volt-400" />
              )}
            </Link>
          </div>
        </header>

        {user.status === "RESTRICTED" && (
          <div className="border-b border-danger-500/30 bg-danger-500/[0.08] px-4 py-2.5 text-center text-sm text-danger-400">
            Your account is restricted. Play and withdrawals are paused while we review.{" "}
            <Link href="/support" className="underline underline-offset-2">
              Contact support
            </Link>
          </div>
        )}

        <main id="main" className="flex-1 pb-24 lg:pb-10">
          {children}
        </main>

        {/* Mobile bottom tabs */}
        <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.06] bg-ink-950/95 backdrop-blur-xl lg:hidden">
          <div className="flex" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
            {NAV.map((item) => {
              const active = isActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "flex flex-1 flex-col items-center gap-1 py-2.5 text-2xs font-medium transition-colors",
                    active ? "text-volt-300" : "text-muted",
                  )}
                >
                  <item.icon className={cn("h-5 w-5", active && "drop-shadow-[0_0_6px_rgba(138,255,60,0.5)]")} />
                  {item.label}
                </Link>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------- Icons ---- */

type IconProps = { className?: string };
const base = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };

function IconHome({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} {...base}>
      <path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
    </svg>
  );
}

function IconTarget({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} {...base}>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1.5" />
    </svg>
  );
}

function IconWallet({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} {...base}>
      <path d="M3 8a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <path d="M16 12h4" />
      <circle cx="16.5" cy="12.5" r="0.6" fill="currentColor" />
    </svg>
  );
}

function IconController({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} {...base}>
      <path d="M6 12h4M8 10v4M15 12h.01M17.5 14h.01" />
      <path d="M17.3 6H6.7A4.7 4.7 0 0 0 2 10.7v3A4.3 4.3 0 0 0 6.3 18c1.4 0 2-1 3.7-1h4c1.7 0 2.3 1 3.7 1a4.3 4.3 0 0 0 4.3-4.3v-3A4.7 4.7 0 0 0 17.3 6z" />
    </svg>
  );
}

function IconUser({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} {...base}>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
    </svg>
  );
}

function IconBell({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} {...base}>
      <path d="M18 9a6 6 0 1 0-12 0c0 5-2 6-2 6h16s-2-1-2-6z" />
      <path d="M10.5 20a2 2 0 0 0 3 0" />
    </svg>
  );
}

function IconArrowUp({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} {...base}>
      <path d="M12 19V5M6 11l6-6 6 6" />
    </svg>
  );
}

function IconShield({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} {...base}>
      <path d="M12 3l7 3v6c0 4.5-3 7.7-7 9-4-1.3-7-4.5-7-9V6z" />
      <path d="M9.5 12l1.8 1.8 3.5-3.5" />
    </svg>
  );
}

function IconLogout({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} {...base}>
      <path d="M15 17l5-5-5-5M20 12H9M11 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5" />
    </svg>
  );
}
