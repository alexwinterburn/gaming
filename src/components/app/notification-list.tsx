"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Card, EmptyState } from "@/components/ui";
import { api } from "@/lib/client/api";
import { cn, formatRelative } from "@/lib/utils";

export type NotificationItem = {
  id: string;
  type: string;
  title: string;
  body: string;
  href: string | null;
  readAt: string | null;
  createdAt: string;
};

const TYPE_STYLE: Record<string, { icon: string; tone: string }> = {
  PRIZE_CREDITED: { icon: "★", tone: "bg-volt-400/12 text-volt-300" },
  MATCH_STARTED: { icon: "▶", tone: "bg-surge-500/12 text-surge-400" },
  MATCH_COMPLETED: { icon: "✓", tone: "bg-white/[0.06] text-white/70" },
  WITHDRAWAL_APPROVED: { icon: "↑", tone: "bg-volt-400/12 text-volt-300" },
  WITHDRAWAL_REJECTED: { icon: "!", tone: "bg-danger-500/12 text-danger-400" },
  VERIFICATION_NEEDED: { icon: "?", tone: "bg-prize-500/12 text-prize-400" },
  ACCOUNT_RESTRICTED: { icon: "!", tone: "bg-danger-500/12 text-danger-400" },
  KYC_REQUIRED: { icon: "ID", tone: "bg-prize-500/12 text-prize-400" },
  CHALLENGE_EXPIRING: { icon: "⏱", tone: "bg-prize-500/12 text-prize-400" },
  PROMO_ANNOUNCEMENT: { icon: "%", tone: "bg-surge-500/12 text-surge-400" },
  PARTNER_APPROVED: { icon: "★", tone: "bg-volt-400/12 text-volt-300" },
  SYSTEM: { icon: "•", tone: "bg-white/[0.06] text-muted" },
};

export function NotificationList({ notifications }: { notifications: NotificationItem[] }) {
  const router = useRouter();
  const [items, setItems] = useState(notifications);
  const [pending, setPending] = useState(false);

  const unread = items.filter((n) => !n.readAt).length;

  async function markAll() {
    setPending(true);
    // Optimistic: the inbox is not load-bearing, so a failed write is a
    // refresh away from correcting itself.
    setItems((list) => list.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })));
    await api.post("/api/notifications/read").catch(() => {});
    setPending(false);
    router.refresh();
  }

  async function markOne(id: string) {
    setItems((list) =>
      list.map((n) => (n.id === id ? { ...n, readAt: n.readAt ?? new Date().toISOString() } : n)),
    );
    await api.post("/api/notifications/read", { ids: [id] }).catch(() => {});
    router.refresh();
  }

  if (items.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M18 9a6 6 0 1 0-12 0c0 5-2 6-2 6h16s-2-1-2-6z" />
              <path d="M10.5 20a2 2 0 0 0 3 0" />
            </svg>
          }
          title="You're all caught up"
          description="Match results, prize credits and account updates will land here."
        />
      </Card>
    );
  }

  return (
    <>
      {unread > 0 && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted">
            {unread} unread notification{unread === 1 ? "" : "s"}
          </p>
          <Button size="sm" variant="ghost" loading={pending} onClick={markAll}>
            Mark all read
          </Button>
        </div>
      )}

      <Card className="divide-y divide-white/[0.04]">
        {items.map((n) => {
          const style = TYPE_STYLE[n.type] ?? TYPE_STYLE.SYSTEM;
          const content = (
            <div className="flex gap-4 p-4">
              <span
                className={cn(
                  "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold",
                  style.tone,
                )}
                aria-hidden
              >
                {style.icon}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-3">
                  <p
                    className={cn(
                      "text-sm font-semibold",
                      n.readAt ? "text-white/70" : "text-white",
                    )}
                  >
                    {n.title}
                  </p>
                  <span className="shrink-0 text-2xs text-muted-soft">
                    {formatRelative(n.createdAt)}
                  </span>
                </div>
                <p className="mt-1 text-sm text-muted text-pretty">{n.body}</p>
              </div>
              {!n.readAt && (
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-volt-400" aria-label="Unread" />
              )}
            </div>
          );

          return n.href ? (
            <Link
              key={n.id}
              href={n.href}
              onClick={() => markOne(n.id)}
              className="block transition-colors hover:bg-white/[0.02]"
            >
              {content}
            </Link>
          ) : (
            <div key={n.id}>{content}</div>
          );
        })}
      </Card>
    </>
  );
}
