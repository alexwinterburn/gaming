import type { Challenge, User } from "@prisma/client";
import { prisma, type Db } from "../db";
import { ZERO, type Cents } from "../money";
import {
  WITHDRAWAL_MIN_ACCOUNT_AGE_HOURS,
  ageFrom,
  resolveDefaultPolicy,
  type JurisdictionPolicy,
} from "./rules";

/**
 * Compliance gate.
 *
 * Every check returns a structured result rather than throwing, so the UI can
 * explain precisely what is blocking a player and the admin tools can show the
 * same reasoning. Callers decide whether a failed check is fatal.
 */

export type CheckResult = {
  code: string;
  label: string;
  passed: boolean;
  detail: string;
  /** Blocking failures stop the action; advisory ones are shown but allowed. */
  severity: "blocking" | "advisory";
};

export type GateResult = {
  allowed: boolean;
  checks: CheckResult[];
  blockers: CheckResult[];
};

function gate(checks: CheckResult[]): GateResult {
  const blockers = checks.filter((c) => !c.passed && c.severity === "blocking");
  return { allowed: blockers.length === 0, checks, blockers };
}

/**
 * Loads the effective policy for a market: database override if an operator has
 * configured one, otherwise the shipped default.
 */
export async function getPolicy(
  countryCode: string | null,
  regionCode: string | null,
  db: Db = prisma,
): Promise<JurisdictionPolicy> {
  if (!countryCode) return resolveDefaultPolicy("ZZ", null);

  const rule =
    (await db.jurisdictionRule.findFirst({
      where: { countryCode: countryCode.toUpperCase(), regionCode: regionCode ?? null },
    })) ??
    (await db.jurisdictionRule.findFirst({
      where: { countryCode: countryCode.toUpperCase(), regionCode: null },
    }));

  if (!rule) return resolveDefaultPolicy(countryCode, regionCode);

  return {
    countryCode: rule.countryCode,
    regionCode: rule.regionCode,
    allowed: rule.allowed,
    minAge: rule.minAge,
    paidPlayAllowed: rule.paidPlayAllowed,
    kycRequiredForPlay: rule.kycRequiredForPlay,
    kycThresholdCents: rule.kycThresholdCents,
    maxDailyEntryCents: rule.maxDailyEntryCents,
    note: rule.note ?? undefined,
  };
}

type ComplianceUser = Pick<
  User,
  | "id"
  | "status"
  | "dateOfBirth"
  | "countryCode"
  | "regionCode"
  | "kycStatus"
  | "termsAcceptedAt"
  | "selfExcludedUntil"
  | "createdAt"
  | "emailVerifiedAt"
>;

/** Baseline gate: may this account use the product at all? */
export async function checkAccountEligibility(
  user: ComplianceUser,
  db: Db = prisma,
): Promise<GateResult & { policy: JurisdictionPolicy }> {
  const policy = await getPolicy(user.countryCode, user.regionCode, db);
  const checks: CheckResult[] = [];

  checks.push({
    code: "account.status",
    label: "Account standing",
    passed: user.status === "ACTIVE" || user.status === "PENDING",
    detail:
      user.status === "SUSPENDED"
        ? "This account is suspended."
        : user.status === "CLOSED"
          ? "This account is closed."
          : user.status === "RESTRICTED"
            ? "This account is restricted."
            : "Account is in good standing.",
    severity: "blocking",
  });

  const now = new Date();
  const selfExcluded = user.selfExcludedUntil && user.selfExcludedUntil > now;
  checks.push({
    code: "responsible.self_exclusion",
    label: "Self-exclusion",
    passed: !selfExcluded,
    detail: selfExcluded
      ? `Self-exclusion is active until ${user.selfExcludedUntil!.toDateString()}.`
      : "No active self-exclusion.",
    severity: "blocking",
  });

  checks.push({
    code: "jurisdiction.allowed",
    label: "Jurisdiction",
    passed: policy.allowed,
    detail: policy.allowed
      ? `${policy.countryCode}${policy.regionCode ? `-${policy.regionCode}` : ""} is an open market.`
      : (policy.note ?? "Podium is not currently available in your location."),
    severity: "blocking",
  });

  const age = user.dateOfBirth ? ageFrom(user.dateOfBirth) : null;
  checks.push({
    code: "age.minimum",
    label: "Age requirement",
    passed: age !== null && age >= policy.minAge,
    detail:
      age === null
        ? "Date of birth has not been provided."
        : age >= policy.minAge
          ? `Verified ${age} years old (minimum ${policy.minAge}).`
          : `You must be at least ${policy.minAge} in your market.`,
    severity: "blocking",
  });

  checks.push({
    code: "terms.accepted",
    label: "Terms accepted",
    passed: Boolean(user.termsAcceptedAt),
    detail: user.termsAcceptedAt ? "Current terms accepted." : "Terms have not been accepted.",
    severity: "blocking",
  });

  return { ...gate(checks), policy };
}

/** Gate for entering a paid challenge. */
export async function checkEntryEligibility(params: {
  user: ComplianceUser;
  challenge: Pick<
    Challenge,
    "entryFeeCents" | "eligibility" | "minSkillRating" | "maxSkillRating" | "minTier" | "gameId"
  >;
  skillRating?: { rating: number; tier: string; confidence: number } | null;
  db?: Db;
}): Promise<GateResult & { policy: JurisdictionPolicy }> {
  const db = params.db ?? prisma;
  const base = await checkAccountEligibility(params.user, db);
  const checks = [...base.checks];
  const { policy } = base;
  const isPaid = params.challenge.entryFeeCents > ZERO;

  if (isPaid) {
    checks.push({
      code: "jurisdiction.paid_play",
      label: "Paid entry permitted",
      passed: policy.paidPlayAllowed,
      detail: policy.paidPlayAllowed
        ? "Paid challenges are available in your market."
        : (policy.note ?? "Paid entry is not available in your market — free challenges still are."),
      severity: "blocking",
    });

    const spentToday = await dailyEntrySpend(params.user.id, db);
    const wouldSpend = spentToday + params.challenge.entryFeeCents;
    checks.push({
      code: "limits.daily_entry",
      label: "Daily entry limit",
      passed: wouldSpend <= policy.maxDailyEntryCents,
      detail:
        wouldSpend <= policy.maxDailyEntryCents
          ? `Within your daily entry limit.`
          : `This would exceed your daily entry limit for ${policy.countryCode}.`,
      severity: "blocking",
    });

    if (policy.kycRequiredForPlay) {
      checks.push({
        code: "kyc.required",
        label: "Identity verification",
        passed: params.user.kycStatus === "APPROVED",
        detail:
          params.user.kycStatus === "APPROVED"
            ? "Identity verified."
            : "Your market requires identity verification before paid entry.",
        severity: "blocking",
      });
    }

    checks.push({
      code: "email.verified",
      label: "Email verified",
      passed: Boolean(params.user.emailVerifiedAt),
      detail: params.user.emailVerifiedAt
        ? "Email address confirmed."
        : "Confirm your email address to enter paid challenges.",
      severity: "advisory",
    });
  }

  const eligibility = (params.challenge.eligibility ?? {}) as {
    allowCountries?: string[];
    denyCountries?: string[];
    minAccountAgeHours?: number;
    requireKyc?: boolean;
    minConfidence?: number;
  };

  if (eligibility.allowCountries?.length) {
    const ok = Boolean(params.user.countryCode && eligibility.allowCountries.includes(params.user.countryCode));
    checks.push({
      code: "challenge.country_allow",
      label: "Region lock",
      passed: ok,
      detail: ok ? "Available in your region." : "This challenge is limited to other regions.",
      severity: "blocking",
    });
  }
  if (eligibility.denyCountries?.length && params.user.countryCode) {
    const denied = eligibility.denyCountries.includes(params.user.countryCode);
    checks.push({
      code: "challenge.country_deny",
      label: "Region lock",
      passed: !denied,
      detail: denied ? "This challenge is not available in your region." : "Available in your region.",
      severity: "blocking",
    });
  }
  if (eligibility.minAccountAgeHours) {
    const hours = (Date.now() - params.user.createdAt.getTime()) / 3_600_000;
    checks.push({
      code: "challenge.account_age",
      label: "Account age",
      passed: hours >= eligibility.minAccountAgeHours,
      detail:
        hours >= eligibility.minAccountAgeHours
          ? "Account is old enough for this challenge."
          : `This challenge requires an account at least ${eligibility.minAccountAgeHours}h old.`,
      severity: "blocking",
    });
  }
  if (eligibility.requireKyc) {
    checks.push({
      code: "challenge.kyc",
      label: "Verified players only",
      passed: params.user.kycStatus === "APPROVED",
      detail:
        params.user.kycStatus === "APPROVED"
          ? "Identity verified."
          : "This challenge is open to identity-verified players only.",
      severity: "blocking",
    });
  }

  const rating = params.skillRating;
  if (params.challenge.minSkillRating !== null && params.challenge.minSkillRating !== undefined) {
    checks.push({
      code: "skill.min",
      label: "Skill floor",
      passed: Boolean(rating && rating.rating >= params.challenge.minSkillRating),
      detail: rating
        ? rating.rating >= params.challenge.minSkillRating
          ? "Your rating meets the floor."
          : `Requires a rating of ${params.challenge.minSkillRating}+.`
        : "Link a game account to get a rating first.",
      severity: "blocking",
    });
  }
  if (params.challenge.maxSkillRating !== null && params.challenge.maxSkillRating !== undefined) {
    checks.push({
      code: "skill.max",
      label: "Skill ceiling",
      passed: Boolean(rating && rating.rating <= params.challenge.maxSkillRating),
      detail:
        rating && rating.rating <= params.challenge.maxSkillRating
          ? "Your rating is within the bracket."
          : `This bracket is capped at ${params.challenge.maxSkillRating}.`,
      severity: "blocking",
    });
  }
  if (eligibility.minConfidence) {
    checks.push({
      code: "skill.confidence",
      label: "Established rating",
      passed: Boolean(rating && rating.confidence >= eligibility.minConfidence),
      detail:
        rating && rating.confidence >= eligibility.minConfidence
          ? "Your rating is established enough."
          : "Play a few more matches so we can establish your rating.",
      severity: "blocking",
    });
  }

  return { ...gate(checks), policy };
}

/** Gate for requesting a withdrawal. This is the strictest path in the product. */
export async function checkWithdrawalEligibility(params: {
  user: ComplianceUser;
  amountCents: Cents;
  db?: Db;
}): Promise<GateResult & { policy: JurisdictionPolicy }> {
  const db = params.db ?? prisma;
  const base = await checkAccountEligibility(params.user, db);
  const checks = [...base.checks];
  const { policy } = base;

  checks.push({
    code: "account.not_restricted",
    label: "Withdrawal permission",
    passed: params.user.status === "ACTIVE",
    detail:
      params.user.status === "ACTIVE"
        ? "Account permitted to withdraw."
        : "Withdrawals are paused while your account is under review.",
    severity: "blocking",
  });

  const accountAgeHours = (Date.now() - params.user.createdAt.getTime()) / 3_600_000;
  checks.push({
    code: "account.age",
    label: "Account age",
    passed: accountAgeHours >= WITHDRAWAL_MIN_ACCOUNT_AGE_HOURS,
    detail:
      accountAgeHours >= WITHDRAWAL_MIN_ACCOUNT_AGE_HOURS
        ? "Account age requirement met."
        : `First withdrawals are available ${WITHDRAWAL_MIN_ACCOUNT_AGE_HOURS}h after sign-up.`,
    severity: "blocking",
  });

  checks.push({
    code: "email.verified",
    label: "Email verified",
    passed: Boolean(params.user.emailVerifiedAt),
    detail: params.user.emailVerifiedAt ? "Email confirmed." : "Confirm your email before withdrawing.",
    severity: "blocking",
  });

  const wallet = await db.wallet.findUnique({ where: { userId: params.user.id } });
  const lifetimeWithdrawn = wallet?.lifetimeWithdrawalsCents ?? ZERO;
  const cumulative = lifetimeWithdrawn + params.amountCents;
  const kycNeeded = policy.kycRequiredForPlay || cumulative >= policy.kycThresholdCents;

  checks.push({
    code: "kyc.threshold",
    label: "Identity verification",
    passed: !kycNeeded || params.user.kycStatus === "APPROVED",
    detail: !kycNeeded
      ? "Below the verification threshold."
      : params.user.kycStatus === "APPROVED"
        ? "Identity verified."
        : "Identity verification is required before this withdrawal can be released.",
    severity: "blocking",
  });

  checks.push({
    code: "wallet.not_frozen",
    label: "Wallet status",
    passed: !(wallet?.frozen ?? false),
    detail: wallet?.frozen ? (wallet.frozenReason ?? "Wallet is on hold.") : "Wallet is active.",
    severity: "blocking",
  });

  const openFlags = await db.fraudFlag.count({
    where: {
      userId: params.user.id,
      status: { in: ["OPEN", "INVESTIGATING"] },
      severity: { in: ["HIGH", "CRITICAL"] },
    },
  });
  checks.push({
    code: "fraud.open_flags",
    label: "Risk review",
    passed: openFlags === 0,
    detail:
      openFlags === 0
        ? "No open risk cases."
        : `${openFlags} open risk case${openFlags === 1 ? "" : "s"} — a reviewer will action this manually.`,
    severity: "blocking",
  });

  const pendingVerification = await db.verificationCase.count({
    where: {
      userId: params.user.id,
      status: { in: ["MANUAL_REVIEW", "AUTO_PENDING", "ESCALATED"] },
    },
  });
  checks.push({
    code: "verification.pending",
    label: "Match verification",
    passed: pendingVerification === 0,
    detail:
      pendingVerification === 0
        ? "No matches awaiting verification."
        : `${pendingVerification} match result${pendingVerification === 1 ? "" : "s"} still being verified.`,
    severity: "advisory",
  });

  return { ...gate(checks), policy };
}

async function dailyEntrySpend(userId: string, db: Db): Promise<Cents> {
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  const agg = await db.challengeEntry.aggregate({
    where: { userId, joinedAt: { gte: since }, status: { notIn: ["VOID"] } },
    _sum: { entryFeeCents: true },
  });
  return agg._sum.entryFeeCents ?? ZERO;
}

/** Records a consent event. Immutable by design — a new grant is a new row. */
export async function recordConsent(params: {
  userId: string;
  kind: string;
  version: string;
  granted?: boolean;
  ip?: string | null;
  userAgent?: string | null;
  db?: Db;
}): Promise<void> {
  const db = params.db ?? prisma;
  await db.consent.create({
    data: {
      userId: params.userId,
      kind: params.kind,
      version: params.version,
      granted: params.granted ?? true,
      ip: params.ip ?? null,
      userAgent: params.userAgent ?? null,
    },
  });
}
