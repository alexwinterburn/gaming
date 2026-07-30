import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/session";
import { listNotifications } from "@/lib/notifications/service";
import { SectionHeading } from "@/components/ui";
import { NotificationList } from "@/components/app/notification-list";

export const metadata: Metadata = { title: "Notifications" };
export const dynamic = "force-dynamic";

export default async function NotificationsPage() {
  const user = await requireUser();
  const { items } = await listNotifications(user.id, { limit: 60 });

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        title="Notifications"
        description="Match updates, prize credits, verification requests and account notices."
      />
      <NotificationList
        notifications={items.map((n) => ({
          id: n.id,
          type: n.type,
          title: n.title,
          body: n.body,
          href: n.href,
          readAt: n.readAt?.toISOString() ?? null,
          createdAt: n.createdAt.toISOString(),
        }))}
      />
    </div>
  );
}
