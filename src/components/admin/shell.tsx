"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Logo } from "@/components/brand";
import { Avatar, Badge } from "@/components/ui";
import { api } from "@/lib/client/api";
import { cn } from "@/lib/utils";

/**
 * Admin console chrome.
 *
 * Deliberately denser and cooler-toned than the player app — staff should never
 * be a click away from confusing the two surfaces. Nav items are filtered by
 * permission so a SUPPORT user simply doesn't see payout approval.
 */

export type AdminNavItem = {
  href: string;
  label: string;
  section: string;
  badge?: number;
};

export function AdminShell({
  user,
  nav,
  children,
}: {
  user: { displayName: string; email: string; role: string; avatarUrl: string | null };
  nav: AdminNavItem[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  const sections = nav.reduce<Record<string, AdminNavItem[]>>((acc, item) => {
    (acc[item.section] ??= []).push(item);
    return acc;
  }, {});

  async function signOut() {
    await api.post("/api/auth/logout").catch(() => {});
    window.location.href = "/";
  }

  const navBody = (
    <>
      {Object.entries(sections).map(([section, items]) => (
        <div key={section} className="mb-5">
          <p className="label mb-2 px-3">{section}</p>
          <div className="space-y-0.5">
            {items.map((item) => {
              const active =
                item.href === "/admin"
                  ? pathname === "/admin"
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className={cn(
                    "flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                    active
                      ? "bg-surge-500/12 text-surge-400"
                      : "text-white/60 hover:bg-white/[0.05] hover:text-white",
                  )}
                >
                  {item.label}
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="tnum flex h-5 min-w-5 items-center justify-center rounded-full bg-prize-500/20 px-1.5 text-2xs font-bold text-prize-400">
                      {item.badge > 99 ? "99+" : item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </>
  );

  return (
    <div className="min-h-dvh lg:flex">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col overflow-y-auto border-r border-white/[0.06] bg-ink-900/60 p-3 lg:flex">
        <div className="flex items-center justify-between px-2 py-2">
          <Logo compact href="/admin" />
          <Badge tone="surge">Admin</Badge>
        </div>

        <nav className="mt-5 flex-1">{navBody}</nav>

        <div className="border-t border-white/[0.06] pt-3">
          <Link
            href="/app/dashboard"
            className="mb-2 block rounded-lg px-3 py-2 text-sm text-white/60 hover:bg-white/[0.05] hover:text-white"
          >
            ← Back to player app
          </Link>
          <div className="flex items-center gap-2.5 px-2">
            <Avatar name={user.displayName} src={user.avatarUrl} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-white">{user.displayName}</p>
              <p className="truncate text-2xs text-muted">{user.role}</p>
            </div>
            <button
              type="button"
              onClick={signOut}
              aria-label="Sign out"
              className="rounded-lg p-1.5 text-muted hover:bg-white/[0.06] hover:text-white"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M15 17l5-5-5-5M20 12H9M11 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-white/[0.06] bg-ink-950/90 px-4 backdrop-blur-xl lg:hidden">
          <div className="flex items-center gap-2">
            <Logo compact href="/admin" />
            <Badge tone="surge">Admin</Badge>
          </div>
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label="Toggle admin navigation"
            aria-expanded={mobileOpen}
            className="rounded-lg p-2 text-white/70 hover:bg-white/[0.06]"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
              {mobileOpen ? (
                <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
              ) : (
                <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
              )}
            </svg>
          </button>
        </header>

        {mobileOpen && (
          <div className="border-b border-white/[0.06] bg-ink-900 p-3 lg:hidden">{navBody}</div>
        )}

        <main id="main" className="flex-1">{children}</main>
      </div>
    </div>
  );
}
