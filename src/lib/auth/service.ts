import { prisma } from "../db";
import { AppError, badRequest, conflict, unauthenticated } from "../errors";
import { audit } from "../audit";
import { ensureWallet } from "../wallet/ledger";
import { recordConsent } from "../compliance/service";
import { resolveDefaultPolicy, TERMS_VERSION, PRIVACY_VERSION, ageFrom } from "../compliance/rules";
import { attachReferral } from "../partners/service";
import { notify } from "../notifications/service";
import { hashPassword, verifyPassword } from "./password";
import { createSession } from "./session";
import type { SignInInput, SignUpInput } from "../validation/schemas";

/**
 * Registration and sign-in.
 *
 * The age and jurisdiction gates run *before* the account exists, not after.
 * Creating a restricted account for someone we already know we cannot serve
 * just means holding their personal data for no reason.
 */

const MAX_FAILED_LOGINS = 8;
const LOCKOUT_MINUTES = 15;

export async function signUp(
  input: SignUpInput,
  meta: { ip?: string | null; userAgent?: string | null } = {},
): Promise<{ userId: string; token: string; expiresAt: Date }> {
  const dob = new Date(input.dateOfBirth);
  const region = input.regionCode || null;
  const policy = resolveDefaultPolicy(input.countryCode, region);

  if (!policy.allowed) {
    throw new AppError(
      "COMPLIANCE_BLOCKED",
      policy.note ?? "Podium isn't available in your location yet. Join the waitlist and we'll let you know.",
    );
  }

  const age = ageFrom(dob);
  if (age < policy.minAge) {
    throw new AppError(
      "COMPLIANCE_BLOCKED",
      `You must be at least ${policy.minAge} to use Podium in ${policy.countryCode}.`,
    );
  }

  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) {
    throw conflict("An account already exists for that email address.");
  }

  const nameTaken = await prisma.userProfile.findUnique({
    where: { displayName: input.displayName },
  });
  if (nameTaken) throw conflict("That display name is taken — try another.");

  const passwordHash = await hashPassword(input.password);

  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        email: input.email,
        passwordHash,
        status: "ACTIVE",
        onboardingStep: "PROFILE_COMPLETED",
        dateOfBirth: dob,
        countryCode: policy.countryCode,
        regionCode: region,
        termsAcceptedAt: new Date(),
        termsVersion: TERMS_VERSION,
        // Email verification is a separate flow; the flag drives paid-entry
        // and withdrawal gating rather than blocking sign-in.
        emailVerifiedAt: null,
        profile: {
          create: {
            displayName: input.displayName,
            marketingOptIn: input.marketingOptIn ?? false,
          },
        },
      },
    });

    await ensureWallet(created.id, tx);

    await recordConsent({ userId: created.id, kind: "terms", version: TERMS_VERSION, ip: meta.ip, userAgent: meta.userAgent, db: tx });
    await recordConsent({ userId: created.id, kind: "privacy", version: PRIVACY_VERSION, ip: meta.ip, userAgent: meta.userAgent, db: tx });
    await recordConsent({ userId: created.id, kind: "age", version: String(policy.minAge), ip: meta.ip, userAgent: meta.userAgent, db: tx });
    await recordConsent({
      userId: created.id,
      kind: "jurisdiction",
      version: `${policy.countryCode}${region ? `-${region}` : ""}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
      db: tx,
    });
    if (input.marketingOptIn) {
      await recordConsent({ userId: created.id, kind: "marketing", version: "1", ip: meta.ip, userAgent: meta.userAgent, db: tx });
    }

    await audit(
      {
        actorId: created.id,
        action: "auth.signup",
        entityType: "User",
        entityId: created.id,
        summary: `Account created in ${policy.countryCode}${region ? `-${region}` : ""}`,
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
      tx,
    );

    return created;
  });

  if (input.referralCode) {
    await attachReferral({ userId: user.id, code: input.referralCode }).catch(() => false);
  }

  await notify({
    userId: user.id,
    type: "SYSTEM",
    title: "Welcome to Podium",
    body: "Link a game account to get your Skill Rating, then pick your first challenge.",
    href: "/app/link-games",
  });

  const session = await createSession(user.id, { role: user.role, status: user.status }, meta);
  return { userId: user.id, ...session };
}

export async function signIn(
  input: SignInInput,
  meta: { ip?: string | null; userAgent?: string | null } = {},
): Promise<{ userId: string; token: string; expiresAt: Date }> {
  const user = await prisma.user.findUnique({ where: { email: input.email } });

  if (user?.lockedUntil && user.lockedUntil > new Date()) {
    const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
    throw new AppError(
      "RATE_LIMITED",
      `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
    );
  }

  // Runs even when the user is missing, so timing doesn't reveal which emails exist.
  const valid = await verifyPassword(input.password, user?.passwordHash ?? null);

  if (!user || !valid) {
    if (user) {
      const failed = user.failedLoginCount + 1;
      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: failed,
          lockedUntil:
            failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : null,
        },
      });
    }
    throw unauthenticated("That email or password isn't right.");
  }

  if (user.deletedAt || user.status === "CLOSED") {
    throw new AppError("FORBIDDEN", "This account has been closed. Contact support if you need help.");
  }
  if (user.status === "SUSPENDED") {
    throw new AppError(
      "FORBIDDEN",
      user.statusReason ?? "This account is suspended. Contact support for details.",
    );
  }

  await prisma.user.update({
    where: { id: user.id },
    data: {
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: new Date(),
      lastLoginIp: meta.ip ?? null,
    },
  });

  await audit({
    actorId: user.id,
    actorRole: user.role,
    action: "auth.signin",
    entityType: "User",
    entityId: user.id,
    summary: "Signed in",
    ip: meta.ip,
    userAgent: meta.userAgent,
  });

  const session = await createSession(user.id, { role: user.role, status: user.status }, meta);
  return { userId: user.id, ...session };
}

/** Records a device fingerprint for risk scoring. Best-effort. */
export async function registerDevice(params: {
  userId: string;
  fingerprint: string;
  userAgent?: string | null;
  ip?: string | null;
}): Promise<void> {
  if (!params.fingerprint) return;
  await prisma.deviceFingerprint.upsert({
    where: { userId_fingerprint: { userId: params.userId, fingerprint: params.fingerprint } },
    create: {
      userId: params.userId,
      fingerprint: params.fingerprint,
      userAgent: params.userAgent ?? null,
      lastIp: params.ip ?? null,
    },
    update: { lastSeenAt: new Date(), lastIp: params.ip ?? null },
  });
}

/** Completes onboarding once the player has everything they need to play. */
export async function advanceOnboarding(userId: string): Promise<string> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    include: { profile: true, gameAccounts: { where: { status: "LINKED" } } },
  });

  let step = user.onboardingStep;
  if (user.termsAcceptedAt && step === "ACCOUNT_CREATED") step = "TERMS_ACCEPTED";
  if (user.profile && step === "TERMS_ACCEPTED") step = "PROFILE_COMPLETED";
  if (user.gameAccounts.length > 0 && step === "PROFILE_COMPLETED") step = "GAME_LINKED";
  if (user.gameAccounts.length > 0 && step === "GAME_LINKED") step = "COMPLETE";

  if (step !== user.onboardingStep) {
    await prisma.user.update({ where: { id: userId }, data: { onboardingStep: step } });
  }
  return step;
}

export async function changePassword(params: {
  userId: string;
  currentPassword: string;
  newPassword: string;
}): Promise<void> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: params.userId } });
  const valid = await verifyPassword(params.currentPassword, user.passwordHash);
  if (!valid) throw unauthenticated("Your current password isn't right.");
  if (params.currentPassword === params.newPassword) {
    throw badRequest("Choose a password you haven't used here before.");
  }

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: params.userId },
      data: { passwordHash: await hashPassword(params.newPassword) },
    });
    // Every other session dies — a password change is often a compromise response.
    await tx.session.updateMany({
      where: { userId: params.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await audit(
      {
        actorId: params.userId,
        action: "auth.password_change",
        entityType: "User",
        entityId: params.userId,
        summary: "Password changed; all sessions revoked",
      },
      tx,
    );
  });
}
