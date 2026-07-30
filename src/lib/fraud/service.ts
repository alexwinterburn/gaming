import type { Prisma } from "@prisma/client";
import { prisma, type Db } from "../db";
import { audit } from "../audit";
import { notFound } from "../errors";
import { notify } from "../notifications/service";
import { assessRisk, levelFor, type RiskAssessment, type RiskSignals } from "./engine";

/**
 * Gathers the signals the risk engine needs and persists its findings.
 *
 * Signal collection is intentionally separate from scoring: the queries here
 * are the part that will change as we add data sources, while the rules stay
 * stable and testable.
 */
export async function collectSignals(userId: string, db: Db = prisma): Promise<RiskSignals> {
  const user = await db.user.findUnique({
    where: { id: userId },
    include: { devices: true, wallet: true },
  });
  if (!user) throw notFound("User not found.");

  const fingerprints = user.devices.map((d) => d.fingerprint);
  const sharedDeviceAccounts = fingerprints.length
    ? await db.deviceFingerprint
        .findMany({
          where: { fingerprint: { in: fingerprints } },
          select: { userId: true },
          distinct: ["userId"],
        })
        .then((rows) => rows.length)
    : 1;

  const since24h = new Date(Date.now() - 86_400_000);
  const recentEntries = await db.challengeEntry.findMany({
    where: { userId, joinedAt: { gte: since24h } },
    select: { ip: true },
  });
  const distinctIps24h = new Set(recentEntries.map((e) => e.ip).filter(Boolean)).size;

  const firstDeposit = await db.ledgerTransaction.findFirst({
    where: { type: "DEPOSIT", entries: { some: { account: { wallet: { userId } } } } },
    orderBy: { postedAt: "asc" },
    select: { postedAt: true },
  });
  const firstWithdrawal = await db.withdrawalRequest.findFirst({
    where: { userId },
    orderBy: { requestedAt: "asc" },
    select: { requestedAt: true },
  });
  const depositToWithdrawalHours =
    firstDeposit && firstWithdrawal
      ? (firstWithdrawal.requestedAt.getTime() - firstDeposit.postedAt.getTime()) / 3_600_000
      : undefined;

  const deposits = user.wallet?.lifetimeDepositsCents ?? 0n;
  const withdrawals = user.wallet?.lifetimeWithdrawalsCents ?? 0n;
  const withdrawalRatio = deposits > 0n ? Number(withdrawals) / Number(deposits) : undefined;

  const ratings = await db.skillRating.findMany({ where: { userId }, select: { id: true, rating: true } });
  const ratingVelocity = ratings.length
    ? await db.skillRatingEvent
        .aggregate({
          where: {
            skillRatingId: { in: ratings.map((r) => r.id) },
            createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) },
          },
          _sum: { delta: true },
        })
        .then((a) => a._sum.delta ?? 0)
    : 0;

  const submissionsLastHour = await db.challengeEntry.count({
    where: { userId, submittedAt: { gte: new Date(Date.now() - 3_600_000) } },
  });

  return {
    sharedDeviceAccounts,
    distinctIps24h,
    depositToWithdrawalHours,
    withdrawalRatio,
    accountAgeHours: (Date.now() - user.createdAt.getTime()) / 3_600_000,
    ratingVelocity,
    submissionsLastHour,
  };
}

/**
 * Runs the engine for a user, upserts their risk profile, and opens fraud flags
 * for findings that are not already open.
 */
export async function evaluateUserRisk(
  userId: string,
  extraSignals: RiskSignals = {},
  opts: { entryId?: string | null; db?: Db } = {},
): Promise<RiskAssessment> {
  const db = opts.db ?? prisma;
  const signals = { ...(await collectSignals(userId, db)), ...extraSignals };
  const assessment = assessRisk(signals);

  await db.riskProfile.upsert({
    where: { userId },
    create: {
      userId,
      score: assessment.score,
      level: assessment.level,
      signals: signals as unknown as Prisma.InputJsonValue,
    },
    update: {
      score: assessment.score,
      level: assessment.level,
      signals: signals as unknown as Prisma.InputJsonValue,
      lastEvaluatedAt: new Date(),
    },
  });

  for (const finding of assessment.findings) {
    // Don't re-raise a flag of the same type that a reviewer hasn't closed yet.
    const open = await db.fraudFlag.findFirst({
      where: { userId, type: finding.type, status: { in: ["OPEN", "INVESTIGATING"] } },
      select: { id: true },
    });
    if (open) continue;

    await db.fraudFlag.create({
      data: {
        userId,
        entryId: opts.entryId ?? null,
        type: finding.type,
        severity: finding.severity,
        score: finding.score,
        title: finding.title,
        detail: finding.detail,
        evidence: finding.evidence as Prisma.InputJsonValue,
      },
    });
  }

  return assessment;
}

export async function resolveFlag(params: {
  flagId: string;
  status: "CONFIRMED" | "DISMISSED" | "INVESTIGATING";
  resolution: string;
  actorId: string;
}): Promise<void> {
  const flag = await prisma.fraudFlag.findUnique({ where: { id: params.flagId } });
  if (!flag) throw notFound("Fraud flag not found.");

  await prisma.$transaction(async (tx) => {
    await tx.fraudFlag.update({
      where: { id: params.flagId },
      data: {
        status: params.status,
        resolution: params.resolution,
        resolvedById: params.status === "INVESTIGATING" ? null : params.actorId,
        resolvedAt: params.status === "INVESTIGATING" ? null : new Date(),
      },
    });

    // A confirmed flag is not just a note — it restricts the account.
    if (params.status === "CONFIRMED") {
      await tx.user.update({
        where: { id: flag.userId },
        data: { status: "RESTRICTED", statusReason: `Confirmed risk case: ${flag.title}` },
      });
      await tx.wallet.updateMany({
        where: { userId: flag.userId },
        data: { frozen: true, frozenReason: "Account under review" },
      });
    }

    await audit(
      {
        actorId: params.actorId,
        action: `fraud.${params.status.toLowerCase()}`,
        entityType: "FraudFlag",
        entityId: params.flagId,
        summary: `${flag.type} marked ${params.status}`,
        before: { status: flag.status },
        after: { status: params.status },
        reason: params.resolution,
      },
      tx,
    );
  });

  if (params.status === "CONFIRMED") {
    await notify({
      userId: flag.userId,
      type: "ACCOUNT_RESTRICTED",
      title: "Your account is under review",
      body: "We've paused play and withdrawals while our team reviews recent activity. Support can walk you through what's needed.",
      href: "/support",
    });
  }
}

export { assessRisk, levelFor };
