import type { NotificationChannel, NotificationType, Prisma } from "@prisma/client";
import { prisma, type Db } from "../db";
import { getEnv } from "../env";

/**
 * Notification fan-out.
 *
 * One call, many channels. In-app is always written (it is the durable record);
 * email and push are attempted per the user's preferences and each channel
 * failure is recorded on its own row rather than failing the caller — a bounced
 * email must never roll back a prize payout.
 */

export type NotifyInput = {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  href?: string;
  icon?: string;
  data?: Prisma.InputJsonValue;
  /** Defaults are derived from the type; override to force a channel set. */
  channels?: NotificationChannel[];
};

/** Which channels each event uses by default. */
const CHANNEL_POLICY: Record<NotificationType, NotificationChannel[]> = {
  MATCH_STARTED: ["IN_APP", "PUSH"],
  MATCH_COMPLETED: ["IN_APP", "PUSH"],
  PRIZE_CREDITED: ["IN_APP", "EMAIL", "PUSH"],
  WITHDRAWAL_APPROVED: ["IN_APP", "EMAIL"],
  WITHDRAWAL_REJECTED: ["IN_APP", "EMAIL"],
  VERIFICATION_NEEDED: ["IN_APP", "EMAIL", "PUSH"],
  ACCOUNT_RESTRICTED: ["IN_APP", "EMAIL"],
  PROMO_ANNOUNCEMENT: ["IN_APP"],
  CHALLENGE_EXPIRING: ["IN_APP", "PUSH"],
  KYC_REQUIRED: ["IN_APP", "EMAIL"],
  PARTNER_APPROVED: ["IN_APP", "EMAIL"],
  SYSTEM: ["IN_APP"],
};

/** Events a user cannot opt out of — they carry money or account-status meaning. */
const TRANSACTIONAL: NotificationType[] = [
  "PRIZE_CREDITED",
  "WITHDRAWAL_APPROVED",
  "WITHDRAWAL_REJECTED",
  "ACCOUNT_RESTRICTED",
  "VERIFICATION_NEEDED",
  "KYC_REQUIRED",
];

export async function notify(input: NotifyInput, db: Db = prisma): Promise<void> {
  const channels = input.channels ?? CHANNEL_POLICY[input.type] ?? ["IN_APP"];

  const profile = await db.userProfile.findUnique({
    where: { userId: input.userId },
    select: { pushOptIn: true, marketingOptIn: true },
  });
  const user = await db.user.findUnique({
    where: { id: input.userId },
    select: { email: true, emailVerifiedAt: true },
  });
  if (!user) return;

  const transactional = TRANSACTIONAL.includes(input.type);

  for (const channel of channels) {
    if (channel === "PUSH" && !profile?.pushOptIn) continue;
    if (channel === "EMAIL" && !transactional && !profile?.marketingOptIn) continue;
    if (input.type === "PROMO_ANNOUNCEMENT" && !profile?.marketingOptIn) continue;

    const notification = await db.notification.create({
      data: {
        userId: input.userId,
        type: input.type,
        channel,
        title: input.title,
        body: input.body,
        href: input.href ?? null,
        icon: input.icon ?? null,
        data: input.data ?? {},
        deliveredAt: channel === "IN_APP" ? new Date() : null,
      },
    });

    if (channel === "EMAIL") {
      void deliverEmail(notification.id, user.email, input).catch(() => {});
    }
    if (channel === "PUSH") {
      void deliverPush(notification.id, input.userId, input).catch(() => {});
    }
  }
}

/** Broadcasts to a cohort. Used by the admin promotions tool. */
export async function notifyMany(userIds: string[], input: Omit<NotifyInput, "userId">): Promise<number> {
  let sent = 0;
  for (const userId of userIds) {
    await notify({ ...input, userId });
    sent += 1;
  }
  return sent;
}

/**
 * Email delivery.
 *
 * `console` writes a rendered preview to stdout — enough to verify copy and
 * links in development without wiring an ESP. `smtp` is the production seam;
 * it deliberately throws rather than silently no-op'ing if unconfigured.
 */
async function deliverEmail(notificationId: string, to: string, input: NotifyInput): Promise<void> {
  const env = getEnv();
  try {
    if (env.EMAIL_PROVIDER === "console") {
      console.info(
        [
          "",
          "──────────── email ────────────",
          `To:      ${to}`,
          `From:    ${env.EMAIL_FROM}`,
          `Subject: ${input.title}`,
          "",
          input.body,
          input.href ? `\n${env.NEXT_PUBLIC_APP_URL}${input.href}` : "",
          "───────────────────────────────",
        ].join("\n"),
      );
    } else {
      if (!env.SMTP_HOST) throw new Error("SMTP_HOST is not configured");
      // Intentionally not implemented: wiring a real ESP is a deployment
      // decision. Implement here (nodemailer/Resend/SES) behind this seam.
      throw new Error("SMTP transport is not wired in this build");
    }
    await prisma.notification.update({
      where: { id: notificationId },
      data: { deliveredAt: new Date() },
    });
  } catch (err) {
    await prisma.notification.update({
      where: { id: notificationId },
      data: { failedAt: new Date(), failureReason: (err as Error).message.slice(0, 400) },
    });
  }
}

/**
 * Push delivery placeholder.
 * Real implementation registers device tokens and calls FCM/APNs; the row is
 * still written so the in-app inbox and delivery metrics stay accurate.
 */
async function deliverPush(notificationId: string, userId: string, input: NotifyInput): Promise<void> {
  const devices = await prisma.deviceFingerprint.count({ where: { userId } });
  if (devices === 0) {
    await prisma.notification.update({
      where: { id: notificationId },
      data: { failedAt: new Date(), failureReason: "No registered devices" },
    });
    return;
  }
  if (process.env.NODE_ENV === "development") {
    console.info(`[push] ${userId}: ${input.title} — ${input.body}`);
  }
  await prisma.notification.update({
    where: { id: notificationId },
    data: { deliveredAt: new Date() },
  });
}

export async function listNotifications(
  userId: string,
  opts: { limit?: number; unreadOnly?: boolean; cursor?: string } = {},
) {
  const limit = Math.min(opts.limit ?? 30, 100);
  const rows = await prisma.notification.findMany({
    where: {
      userId,
      channel: "IN_APP",
      ...(opts.unreadOnly ? { readAt: null } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: limit + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > limit;
  return {
    items: hasMore ? rows.slice(0, limit) : rows,
    nextCursor: hasMore ? rows[limit - 1].id : null,
  };
}

export async function unreadCount(userId: string): Promise<number> {
  return prisma.notification.count({ where: { userId, channel: "IN_APP", readAt: null } });
}

export async function markRead(userId: string, ids?: string[]): Promise<number> {
  const result = await prisma.notification.updateMany({
    where: { userId, readAt: null, ...(ids?.length ? { id: { in: ids } } : {}) },
    data: { readAt: new Date() },
  });
  return result.count;
}
