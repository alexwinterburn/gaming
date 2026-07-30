import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { can, isStaff } from "@/lib/auth/rbac";
import { prisma } from "@/lib/db";
import { AdminShell, type AdminNavItem } from "@/components/admin/shell";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/admin");
  if (!isStaff(user.role)) redirect("/app/dashboard");

  // Queue depths are shown in the nav so nothing sits unnoticed.
  const [pendingVerifications, pendingPayouts, openFlags, openTickets, pendingKyc, pendingPartners] =
    await Promise.all([
      prisma.verificationCase.count({ where: { status: { in: ["MANUAL_REVIEW", "ESCALATED", "AUTO_FAILED"] } } }),
      prisma.withdrawalRequest.count({ where: { status: { in: ["REQUESTED", "COMPLIANCE_HOLD"] } } }),
      prisma.fraudFlag.count({ where: { status: { in: ["OPEN", "INVESTIGATING"] } } }),
      prisma.supportTicket.count({ where: { status: { in: ["OPEN", "WAITING_ON_SUPPORT"] } } }),
      prisma.user.count({ where: { kycStatus: { in: ["PENDING", "IN_REVIEW"] } } }),
      prisma.partner.count({ where: { status: { in: ["APPLIED", "IN_REVIEW"] } } }),
    ]);

  const all: (AdminNavItem & { permission?: Parameters<typeof can>[1] })[] = [
    { href: "/admin", label: "Overview", section: "Operations" },
    { href: "/admin/verifications", label: "Verifications", section: "Operations", badge: pendingVerifications, permission: "verification.review" },
    { href: "/admin/payouts", label: "Payouts", section: "Operations", badge: pendingPayouts, permission: "payout.review" },
    { href: "/admin/fraud", label: "Risk & fraud", section: "Operations", badge: openFlags, permission: "fraud.read" },
    { href: "/admin/support", label: "Support", section: "Operations", badge: openTickets, permission: "support.read" },

    { href: "/admin/users", label: "Users", section: "Accounts", permission: "user.read" },
    { href: "/admin/kyc", label: "KYC review", section: "Accounts", badge: pendingKyc, permission: "kyc.review" },
    { href: "/admin/wallets", label: "Wallets & ledger", section: "Accounts", permission: "wallet.read" },
    { href: "/admin/partners", label: "Partners", section: "Accounts", badge: pendingPartners, permission: "partner.review" },

    { href: "/admin/challenges", label: "Challenges", section: "Content", permission: "challenge.read" },
    { href: "/admin/promos", label: "Promotions", section: "Content", permission: "promo.manage" },
    { href: "/admin/cms", label: "CMS", section: "Content", permission: "cms.manage" },

    { href: "/admin/analytics", label: "Analytics", section: "Insight", permission: "analytics.read" },
    { href: "/admin/model", label: "House model", section: "Insight", permission: "analytics.read" },
    { href: "/admin/audit", label: "Audit log", section: "Insight", permission: "audit.read" },
    { href: "/admin/settings", label: "Settings", section: "Insight", permission: "settings.manage" },
  ];

  const nav = all
    .filter((item) => !item.permission || can(user.role, item.permission))
    .map(({ permission: _p, ...item }) => item);

  return (
    <AdminShell
      user={{
        displayName: user.displayName ?? user.email.split("@")[0],
        email: user.email,
        role: user.role,
        avatarUrl: user.avatarUrl,
      }}
      nav={nav}
    >
      {children}
    </AdminShell>
  );
}
