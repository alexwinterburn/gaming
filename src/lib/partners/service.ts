import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { badRequest, conflict, notFound } from "../errors";
import { ZERO, applyBps, type Cents } from "../money";
import { referralCode } from "../crypto";
import { slugify } from "../utils";
import { audit } from "../audit";
import { notify } from "../notifications/service";
import { creditPromo } from "../wallet/service";

/**
 * Partner / creator program.
 *
 * Partners earn a share of the platform rake on entries from players they
 * referred. Attribution is first-touch and permanent: the referral row is
 * written when the account is created and never reassigned, which avoids the
 * usual last-click disputes between creators.
 */

export const REFERRAL_COOKIE = "podium_ref";
export const REFERRAL_TTL_DAYS = 30;

export async function applyForPartner(params: {
  userId: string;
  displayName: string;
  handle: string;
  platforms: { network: string; url: string; followers?: number }[];
  audienceSize: number;
  note?: string;
}): Promise<{ id: string; referralCode: string }> {
  const existing = await prisma.partner.findUnique({ where: { userId: params.userId } });
  if (existing) {
    throw conflict(
      existing.status === "APPROVED"
        ? "You're already a Podium partner."
        : "You already have an application in review.",
    );
  }

  const handle = slugify(params.handle);
  if (handle.length < 3) throw badRequest("Choose a handle with at least 3 characters.");

  const taken = await prisma.partner.findUnique({ where: { handle } });
  if (taken) throw conflict("That partner handle is taken.");

  if (params.platforms.length === 0) {
    throw badRequest("Add at least one channel so we can review your application.");
  }

  const partner = await prisma.$transaction(async (tx) => {
    const created = await tx.partner.create({
      data: {
        userId: params.userId,
        handle,
        displayName: params.displayName,
        status: "IN_REVIEW",
        referralCode: referralCode(8),
        platforms: params.platforms as unknown as Prisma.InputJsonValue,
        audienceSize: params.audienceSize,
        applicationNote: params.note ?? null,
      },
    });
    await audit(
      {
        actorId: params.userId,
        action: "partner.apply",
        entityType: "Partner",
        entityId: created.id,
        summary: `Partner application submitted for @${handle}`,
      },
      tx,
    );
    return created;
  });

  return { id: partner.id, referralCode: partner.referralCode };
}

/** Approves or rejects a partner application. */
export async function decidePartnerApplication(params: {
  partnerId: string;
  approved: boolean;
  actorId: string;
  note?: string;
  revShareBps?: number;
}): Promise<void> {
  const partner = await prisma.partner.findUnique({ where: { id: params.partnerId } });
  if (!partner) throw notFound("Partner not found.");
  if (partner.status === "APPROVED" && params.approved) {
    throw conflict("This partner is already approved.");
  }
  if (params.revShareBps !== undefined && (params.revShareBps < 0 || params.revShareBps > 5000)) {
    throw badRequest("Revenue share must be between 0 and 5000 basis points.");
  }

  await prisma.$transaction(async (tx) => {
    await tx.partner.update({
      where: { id: params.partnerId },
      data: {
        status: params.approved ? "APPROVED" : "REJECTED",
        approvedAt: params.approved ? new Date() : null,
        approvedById: params.approved ? params.actorId : null,
        rejectionNote: params.approved ? null : (params.note ?? "Not a fit at this time."),
        ...(params.revShareBps !== undefined ? { revShareBps: params.revShareBps } : {}),
        ...(params.approved ? { campaignSlug: partner.campaignSlug ?? partner.handle } : {}),
      },
    });

    if (params.approved) {
      await tx.user.update({
        where: { id: partner.userId },
        data: { role: "PARTNER" },
      });
    }

    await audit(
      {
        actorId: params.actorId,
        action: params.approved ? "partner.approve" : "partner.reject",
        entityType: "Partner",
        entityId: params.partnerId,
        summary: `Partner @${partner.handle} ${params.approved ? "approved" : "rejected"}`,
        before: { status: partner.status },
        after: { status: params.approved ? "APPROVED" : "REJECTED" },
        reason: params.note ?? null,
      },
      tx,
    );
  });

  await notify({
    userId: partner.userId,
    type: params.approved ? "PARTNER_APPROVED" : "SYSTEM",
    title: params.approved ? "You're a Podium partner" : "Partner application update",
    body: params.approved
      ? "Your partner dashboard and referral link are live. Share your link to start earning."
      : (params.note ?? "We're not moving forward right now, but you're welcome to reapply."),
    href: params.approved ? "/app/partner" : "/partners",
  });
}

/**
 * Records a referral at sign-up. First-touch: if the user already has a
 * referral row, nothing changes.
 */
export async function attachReferral(params: {
  userId: string;
  code: string;
  utm?: Record<string, string>;
}): Promise<boolean> {
  const existing = await prisma.referral.findUnique({ where: { referredId: params.userId } });
  if (existing) return false;

  const partner = await prisma.partner.findFirst({
    where: { referralCode: params.code.toUpperCase(), status: "APPROVED" },
  });
  const referrer = partner
    ? null
    : await prisma.user.findFirst({
        where: { partner: { referralCode: params.code.toUpperCase() } },
        select: { id: true },
      });

  if (!partner && !referrer) return false;
  // A partner cannot refer themselves.
  if (partner?.userId === params.userId) return false;

  await prisma.$transaction(async (tx) => {
    await tx.referral.create({
      data: {
        partnerId: partner?.id ?? null,
        referrerId: partner?.userId ?? referrer?.id ?? null,
        referredId: params.userId,
        code: params.code.toUpperCase(),
        utm: (params.utm ?? {}) as Prisma.InputJsonValue,
      },
    });
    await tx.user.update({
      where: { id: params.userId },
      data: { referredByCode: params.code.toUpperCase() },
    });
    if (partner) {
      await tx.partner.update({
        where: { id: partner.id },
        data: { lifetimeReferrals: { increment: 1 } },
      });
    }
  });

  return true;
}

/**
 * Marks a referral converted on first deposit and pays the signup bonus.
 * Called from the deposit path.
 */
export async function convertReferral(userId: string): Promise<void> {
  const referral = await prisma.referral.findUnique({
    where: { referredId: userId },
    include: { partner: true },
  });
  if (!referral || referral.convertedAt) return;

  await prisma.referral.update({
    where: { id: referral.id },
    data: { convertedAt: new Date(), firstDepositAt: new Date() },
  });

  if (referral.partner?.status === "APPROVED" && referral.partner.signupBonusCents > ZERO) {
    await creditPromo({
      userId: referral.partner.userId,
      amountCents: referral.partner.signupBonusCents,
      reference: `referral-signup:${referral.id}`,
      description: `Referral bonus — new player from @${referral.partner.handle}`,
    });
    await prisma.partner.update({
      where: { id: referral.partner.id },
      data: { lifetimeEarnedCents: { increment: referral.partner.signupBonusCents } },
    });
  }
}

/**
 * Credits a partner their share of the rake from a referred player's entry.
 * Called at challenge settlement.
 */
export async function accrueReferralRevenue(params: {
  playerId: string;
  entryId: string;
  rakeCents: Cents;
}): Promise<Cents> {
  if (params.rakeCents <= ZERO) return ZERO;

  const referral = await prisma.referral.findUnique({
    where: { referredId: params.playerId },
    include: { partner: true },
  });
  if (!referral?.partner || referral.partner.status !== "APPROVED") return ZERO;

  const share = applyBps(params.rakeCents, referral.partner.revShareBps);
  if (share <= ZERO) return ZERO;

  await creditPromo({
    userId: referral.partner.userId,
    amountCents: share,
    reference: `referral-rev:${params.entryId}`,
    description: `Partner revenue share — @${referral.partner.handle}`,
  });

  await prisma.$transaction([
    prisma.partner.update({
      where: { id: referral.partner.id },
      data: { lifetimeEarnedCents: { increment: share } },
    }),
    prisma.referral.update({
      where: { id: referral.id },
      data: { rewardCents: { increment: share }, rewardPaidAt: new Date() },
    }),
  ]);

  return share;
}

export async function getPartnerDashboard(userId: string) {
  const partner = await prisma.partner.findUnique({
    where: { userId },
    include: {
      referrals: {
        include: { referred: { select: { id: true, createdAt: true, profile: { select: { displayName: true } } } } },
        orderBy: { createdAt: "desc" },
        take: 50,
      },
    },
  });
  if (!partner) return null;

  const converted = partner.referrals.filter((r) => r.convertedAt).length;
  const last30 = partner.referrals.filter(
    (r) => r.createdAt.getTime() > Date.now() - 30 * 86_400_000,
  ).length;

  return {
    partner,
    stats: {
      totalReferrals: partner.lifetimeReferrals,
      converted,
      conversionRate: partner.referrals.length > 0 ? converted / partner.referrals.length : 0,
      last30,
      lifetimeEarnedCents: partner.lifetimeEarnedCents,
    },
  };
}
