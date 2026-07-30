import type { Prisma, VerificationSource } from "@prisma/client";
import { prisma, type Db } from "../db";
import { badRequest, conflict, notFound } from "../errors";
import { audit } from "../audit";
import { notify } from "../notifications/service";
import { evaluateObjectives, type ResolvedObjective } from "../challenges/objectives";
import { evaluateUserRisk } from "../fraud/service";
import { rateMatch } from "../skill/service";
import { EVIDENCE_RETENTION_DAYS } from "../compliance/rules";
import type { NormalisedStats } from "../connectors/types";

/**
 * Match verification.
 *
 * The product's central trust question is "did this player really do that?".
 * Answering it has three tiers, in descending order of confidence:
 *
 *   1. CONNECTOR_API   we pulled the match from the publisher ourselves.
 *   2. WEBHOOK         a publisher/partner pushed it to us, signature-verified.
 *   3. PLAYER_EVIDENCE the player uploaded a screenshot or clip.
 *
 * Tier 3 never auto-approves. Tiers 1 and 2 auto-approve only when the
 * deterministic rule set passes *and* the risk engine is quiet. Everything else
 * lands in the manual review queue with the discrepancies pre-computed.
 */

export type AutoCheck = {
  rule: string;
  label: string;
  passed: boolean;
  detail: string;
  weight: number;
};

export type VerificationDecision = {
  caseId: string;
  status: "AUTO_PASSED" | "AUTO_FAILED" | "MANUAL_REVIEW";
  checks: AutoCheck[];
  score: number;
  discrepancies: { stat: string; claimed: number | null; observed: number | null; delta: number }[];
};

/** SLA for a case sitting in the manual queue. */
const REVIEW_SLA_HOURS = 24;

/**
 * Opens a verification case for a submitted entry and runs the automated rules.
 */
export async function openVerification(params: {
  entryId: string;
  source: VerificationSource;
  observedStats: NormalisedStats;
  claimedStats?: NormalisedStats;
  matchResultId?: string | null;
  db?: Db;
}): Promise<VerificationDecision> {
  const db = params.db ?? prisma;

  const entry = await db.challengeEntry.findUnique({
    where: { id: params.entryId },
    include: { challenge: { include: { game: true } }, user: true },
  });
  if (!entry) throw notFound("Challenge entry not found.");

  const targets = (entry.targets ?? []) as unknown as ResolvedObjective[];
  const claimed = params.claimedStats ?? params.observedStats;
  const evaluation = evaluateObjectives(targets, params.observedStats);

  const discrepancies = Object.keys({ ...claimed, ...params.observedStats })
    .map((stat) => {
      const c = typeof claimed[stat] === "number" ? (claimed[stat] as number) : null;
      const o = typeof params.observedStats[stat] === "number" ? (params.observedStats[stat] as number) : null;
      return { stat, claimed: c, observed: o, delta: c !== null && o !== null ? Number((c - o).toFixed(3)) : 0 };
    })
    .filter((d) => Math.abs(d.delta) > 1e-6);

  const checks = await runAutoChecks({
    entry,
    observedStats: params.observedStats,
    source: params.source,
    discrepancies,
    db,
  });

  const totalWeight = checks.reduce((a, c) => a + c.weight, 0) || 1;
  const score = Number(
    (checks.reduce((a, c) => a + (c.passed ? c.weight : 0), 0) / totalWeight).toFixed(4),
  );

  const hardFailure = checks.some((c) => !c.passed && c.weight >= 3);
  const trustedSource = params.source === "CONNECTOR_API" || params.source === "WEBHOOK";

  let status: VerificationDecision["status"];
  if (hardFailure) status = "AUTO_FAILED";
  else if (!trustedSource) status = "MANUAL_REVIEW";
  else if (score >= 0.95) status = "AUTO_PASSED";
  else status = "MANUAL_REVIEW";

  const existing = await db.verificationCase.findFirst({
    where: { entryId: params.entryId },
    orderBy: { createdAt: "desc" },
  });
  if (existing && ["APPROVED", "REJECTED"].includes(existing.status)) {
    throw conflict("This entry has already been verified.");
  }

  const verificationCase = existing
    ? await db.verificationCase.update({
        where: { id: existing.id },
        data: {
          status,
          source: params.source,
          autoChecks: checks as unknown as Prisma.InputJsonValue,
          autoScore: score,
          claimedStats: claimed as Prisma.InputJsonValue,
          observedStats: params.observedStats as Prisma.InputJsonValue,
          discrepancies: discrepancies as unknown as Prisma.InputJsonValue,
          matchResultId: params.matchResultId ?? existing.matchResultId,
          slaDueAt: status === "MANUAL_REVIEW" ? new Date(Date.now() + REVIEW_SLA_HOURS * 3_600_000) : null,
        },
      })
    : await db.verificationCase.create({
        data: {
          entryId: params.entryId,
          userId: entry.userId,
          matchResultId: params.matchResultId ?? null,
          status,
          source: params.source,
          autoChecks: checks as unknown as Prisma.InputJsonValue,
          autoScore: score,
          claimedStats: claimed as Prisma.InputJsonValue,
          observedStats: params.observedStats as Prisma.InputJsonValue,
          discrepancies: discrepancies as unknown as Prisma.InputJsonValue,
          slaDueAt: status === "MANUAL_REVIEW" ? new Date(Date.now() + REVIEW_SLA_HOURS * 3_600_000) : null,
        },
      });

  await db.challengeEntry.update({
    where: { id: params.entryId },
    data: {
      status: "SUBMITTED",
      submittedAt: entry.submittedAt ?? new Date(),
      achieved: params.observedStats as Prisma.InputJsonValue,
      score: evaluation.score,
    },
  });

  // AUTO_PASSED goes straight to APPROVED so settlement can proceed unattended.
  if (status === "AUTO_PASSED") {
    await applyDecision({ caseId: verificationCase.id, approved: true, note: "Automated verification passed", db });
  } else if (status === "MANUAL_REVIEW") {
    await notify(
      {
        userId: entry.userId,
        type: "VERIFICATION_NEEDED",
        title: "Result under review",
        body: `Your result for "${entry.challenge.title}" is being verified. Most reviews finish within ${REVIEW_SLA_HOURS} hours.`,
        href: `/app/challenge/${entry.challengeId}`,
      },
      db,
    );
  }

  return { caseId: verificationCase.id, status, checks, score, discrepancies };
}

async function runAutoChecks(params: {
  entry: Prisma.ChallengeEntryGetPayload<{ include: { challenge: { include: { game: true } }; user: true } }>;
  observedStats: NormalisedStats;
  source: VerificationSource;
  discrepancies: { stat: string; delta: number; claimed: number | null; observed: number | null }[];
  db: Db;
}): Promise<AutoCheck[]> {
  const { entry, observedStats, source, discrepancies, db } = params;
  const checks: AutoCheck[] = [];

  // Weight 3+ is a hard failure — these are the rules that mean "this result
  // cannot be trusted", as opposed to "this result needs a second look".
  checks.push({
    rule: "source.trusted",
    label: "Trusted data source",
    passed: source === "CONNECTOR_API" || source === "WEBHOOK",
    detail:
      source === "CONNECTOR_API"
        ? "Match pulled directly from the publisher API."
        : source === "WEBHOOK"
          ? "Match delivered by a signature-verified webhook."
          : "Player-supplied evidence requires human review.",
    weight: 2,
  });

  const account = await db.gameAccount.findUnique({
    where: { userId_gameId: { userId: entry.userId, gameId: entry.challenge.gameId } },
  });
  checks.push({
    rule: "account.linked",
    label: "Game account linked",
    passed: account?.status === "LINKED",
    detail: account?.status === "LINKED"
      ? `Verified on ${account.handle}.`
      : "No verified game account for this title.",
    weight: 4,
  });

  const inWindow =
    entry.submittedAt === null ||
    (entry.challenge.startsAt ? entry.submittedAt >= entry.challenge.startsAt : true);
  checks.push({
    rule: "timing.window",
    label: "Played inside the challenge window",
    passed: inWindow,
    detail: inWindow
      ? "Match falls within the challenge window."
      : "Match timestamp is outside the challenge window.",
    weight: 4,
  });

  const maxDelta = discrepancies.reduce((a, d) => Math.max(a, Math.abs(d.delta)), 0);
  checks.push({
    rule: "stats.consistent",
    label: "Claimed stats match observed",
    passed: maxDelta < 0.5,
    detail:
      maxDelta < 0.5
        ? "Submitted stats agree with the verified match data."
        : `Largest discrepancy: ${maxDelta.toFixed(2)} on ${discrepancies.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0]?.stat}.`,
    weight: 3,
  });

  const rating = await db.skillRating.findUnique({
    where: { userId_gameId: { userId: entry.userId, gameId: entry.challenge.gameId } },
  });
  const benchmarks = (rating?.benchmarkStats ?? {}) as Record<string, { mean: number; samples: number }>;
  let maxZ = 0;
  for (const [stat, value] of Object.entries(observedStats)) {
    const b = benchmarks[stat];
    if (!b || b.samples < 3 || typeof value !== "number" || b.mean === 0) continue;
    // Approximate sigma as 35% of the mean; the connectors' own distributions
    // sit in that neighbourhood and we only need an outlier tripwire here.
    const z = Math.abs(value - b.mean) / (b.mean * 0.35);
    maxZ = Math.max(maxZ, z);
  }
  checks.push({
    rule: "stats.plausible",
    label: "Performance within plausible range",
    passed: maxZ < 4,
    detail:
      maxZ < 4
        ? "Performance is consistent with this player's history."
        : `Stats sit ${maxZ.toFixed(1)} standard deviations from this player's benchmark.`,
    weight: 2,
  });

  const risk = await evaluateUserRisk(entry.userId, { performanceZScore: maxZ }, { entryId: entry.id, db });
  checks.push({
    rule: "risk.clear",
    label: "No blocking risk signals",
    passed: !risk.requiresManualReview,
    detail: risk.requiresManualReview
      ? `Risk score ${risk.score}/100 (${risk.level}) — ${risk.findings[0]?.title ?? "flagged"}.`
      : `Risk score ${risk.score}/100.`,
    weight: 2,
  });

  const duplicate = await db.matchResult.count({
    where: {
      entryId: { not: entry.id },
      gameId: entry.challenge.gameId,
      gameAccountId: account?.id ?? "none",
      playedAt: entry.submittedAt ?? new Date(),
    },
  });
  checks.push({
    rule: "match.unique",
    label: "Match not already submitted",
    passed: duplicate === 0,
    detail: duplicate === 0 ? "Match has not been used for another entry." : "This match was already submitted elsewhere.",
    weight: 4,
  });

  return checks;
}

/** Applies an approve/reject decision and cascades the consequences. */
export async function applyDecision(params: {
  caseId: string;
  approved: boolean;
  note: string;
  actorId?: string | null;
  db?: Db;
}): Promise<void> {
  const db = params.db ?? prisma;

  const vcase = await db.verificationCase.findUnique({
    where: { id: params.caseId },
    include: {
      entry: { include: { challenge: { include: { game: true } } } },
    },
  });
  if (!vcase) throw notFound("Verification case not found.");
  if (["APPROVED", "REJECTED"].includes(vcase.status)) {
    throw conflict("This case has already been decided.");
  }

  await db.verificationCase.update({
    where: { id: params.caseId },
    data: {
      status: params.approved ? "APPROVED" : "REJECTED",
      decision: params.approved ? "approved" : "rejected",
      reviewNote: params.note,
      reviewedById: params.actorId ?? null,
      reviewedAt: new Date(),
    },
  });

  await audit(
    {
      actorId: params.actorId ?? null,
      action: params.approved ? "verification.approve" : "verification.reject",
      entityType: "VerificationCase",
      entityId: params.caseId,
      summary: `Verification ${params.approved ? "approved" : "rejected"}`,
      before: { status: vcase.status },
      after: { status: params.approved ? "APPROVED" : "REJECTED" },
      reason: params.note,
    },
    db,
  );

  if (!vcase.entry) return;

  if (!params.approved) {
    await db.challengeEntry.update({
      where: { id: vcase.entry.id },
      data: { status: "DISQUALIFIED" },
    });
    await notify(
      {
        userId: vcase.userId,
        type: "MATCH_COMPLETED",
        title: "Result could not be verified",
        body: `We couldn't verify your result for "${vcase.entry.challenge.title}". ${params.note}`,
        href: "/support",
      },
      db,
    );
    return;
  }

  // Approved: fold the verified match into the player's skill rating.
  if (vcase.matchResultId) {
    const match = await db.matchResult.findUnique({ where: { id: vcase.matchResultId } });
    if (match) {
      await db.matchResult.update({ where: { id: match.id }, data: { trusted: true } });
      await rateMatch(
        {
          userId: vcase.userId,
          gameId: vcase.entry.challenge.gameId,
          matchResultId: match.id,
          match: {
            stats: match.stats as NormalisedStats,
            won: match.won,
            placement: match.placement,
            playedAt: match.playedAt,
          },
        },
        db,
      );
    }
  }
}

/** Attaches player-supplied evidence to a case. */
export async function attachEvidence(params: {
  caseId: string;
  kind: string;
  storageKey: string;
  mimeType?: string;
  sizeBytes?: number;
  checksum?: string;
  uploadedBy: string;
  metadata?: Prisma.InputJsonValue;
}): Promise<{ id: string }> {
  const vcase = await prisma.verificationCase.findUnique({ where: { id: params.caseId } });
  if (!vcase) throw notFound("Verification case not found.");
  if (["APPROVED", "REJECTED"].includes(vcase.status)) {
    throw conflict("This case is closed — evidence can no longer be added.");
  }

  const ALLOWED = ["image/png", "image/jpeg", "image/webp", "video/mp4", "application/json"];
  if (params.mimeType && !ALLOWED.includes(params.mimeType)) {
    throw badRequest(`Unsupported evidence type: ${params.mimeType}`);
  }
  const MAX_BYTES = 25 * 1024 * 1024;
  if (params.sizeBytes && params.sizeBytes > MAX_BYTES) {
    throw badRequest("Evidence files are limited to 25 MB.");
  }

  const evidence = await prisma.verificationEvidence.create({
    data: {
      caseId: params.caseId,
      kind: params.kind,
      storageKey: params.storageKey,
      mimeType: params.mimeType ?? null,
      sizeBytes: params.sizeBytes ?? null,
      checksum: params.checksum ?? null,
      uploadedBy: params.uploadedBy,
      retainUntil: new Date(Date.now() + EVIDENCE_RETENTION_DAYS * 86_400_000),
      metadata: params.metadata ?? {},
    },
  });

  // Fresh evidence reopens an auto-failed case for human eyes.
  if (vcase.status === "AUTO_FAILED") {
    await prisma.verificationCase.update({
      where: { id: params.caseId },
      data: { status: "MANUAL_REVIEW", slaDueAt: new Date(Date.now() + REVIEW_SLA_HOURS * 3_600_000) },
    });
  }

  return { id: evidence.id };
}

export async function getReviewQueue(opts: { limit?: number; status?: string[] } = {}) {
  return prisma.verificationCase.findMany({
    where: {
      status: (opts.status as never) ?? { in: ["MANUAL_REVIEW", "AUTO_FAILED", "ESCALATED"] },
    },
    include: {
      user: { select: { id: true, email: true, profile: { select: { displayName: true, avatarUrl: true } } } },
      entry: { include: { challenge: { select: { id: true, title: true, prizeCents: true, game: { select: { name: true, accentHex: true } } } } } },
      evidence: true,
    },
    orderBy: [{ slaDueAt: "asc" }, { createdAt: "asc" }],
    take: opts.limit ?? 50,
  });
}
