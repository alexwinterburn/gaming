import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { isStaff } from "@/lib/auth/rbac";
import { getWallet } from "@/lib/wallet/service";
import { unreadCount } from "@/lib/notifications/service";
import { AppShell } from "@/components/app/shell";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/app/dashboard");

  // A closed or suspended account gets a plain explanation, not the app shell.
  if (user.status === "SUSPENDED" || user.status === "CLOSED") {
    return (
      <div className="flex min-h-dvh items-center justify-center px-4">
        <div className="surface-raised max-w-md p-8 text-center">
          <h1 className="text-xl font-bold text-white">Account unavailable</h1>
          <p className="mt-3 text-sm text-muted text-pretty">
            This account is currently {user.status.toLowerCase()}. Our support team can explain what
            happened and what&apos;s needed to resolve it.
          </p>
          <a
            href="/support"
            className="mt-6 inline-flex h-11 items-center rounded-xl bg-volt-400 px-5 text-sm font-semibold text-ink-950"
          >
            Contact support
          </a>
        </div>
      </div>
    );
  }

  const [wallet, unread] = await Promise.all([getWallet(user.id), unreadCount(user.id)]);

  return (
    <AppShell
      user={{
        displayName: user.displayName ?? user.email.split("@")[0],
        avatarUrl: user.avatarUrl,
        email: user.email,
        role: user.role,
        status: user.status,
      }}
      availableCents={Number(wallet.availableCents)}
      unreadCount={unread}
      isStaff={isStaff(user.role)}
    >
      {children}
    </AppShell>
  );
}
