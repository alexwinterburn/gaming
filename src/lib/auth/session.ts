import { SignJWT, jwtVerify } from "jose";
import { cookies, headers } from "next/headers";
import type { AccountStatus, UserRole } from "@prisma/client";
import { prisma } from "../db";
import { getEnv, isProduction } from "../env";
import { randomToken, sha256 } from "../crypto";
import { unauthenticated, forbidden } from "../errors";
import { isStaff, type Permission, assertCan } from "./rbac";

export const SESSION_COOKIE = "podium_session";
const SESSION_DAYS = 14;

export type SessionClaims = {
  sub: string;
  sid: string;
  role: UserRole;
  status: AccountStatus;
};

export type CurrentUser = {
  id: string;
  email: string;
  role: UserRole;
  status: AccountStatus;
  onboardingStep: string;
  kycStatus: string;
  countryCode: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  sessionId: string;
};

function secret(): Uint8Array {
  return new TextEncoder().encode(getEnv().AUTH_SECRET);
}

/**
 * Issues a session. The JWT is the fast path (no DB read on every request);
 * the Session row is the authority that lets us revoke server-side.
 */
export async function createSession(
  userId: string,
  claims: Omit<SessionClaims, "sub" | "sid">,
  meta: { ip?: string | null; userAgent?: string | null } = {},
): Promise<{ token: string; expiresAt: Date }> {
  const raw = randomToken(32);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);

  const session = await prisma.session.create({
    data: {
      userId,
      tokenHash: sha256(raw),
      expiresAt,
      ip: meta.ip ?? null,
      userAgent: meta.userAgent ?? null,
    },
  });

  const token = await new SignJWT({ sid: session.id, role: claims.role, status: claims.status })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setIssuer("podium")
    .setAudience("podium.app")
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(secret());

  return { token, expiresAt };
}

export async function setSessionCookie(token: string, expiresAt: Date): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isProduction(),
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
}

export async function verifySessionToken(token: string): Promise<SessionClaims | null> {
  try {
    const { payload } = await jwtVerify(token, secret(), {
      issuer: "podium",
      audience: "podium.app",
    });
    if (!payload.sub || typeof payload.sid !== "string") return null;
    return {
      sub: payload.sub,
      sid: payload.sid,
      role: payload.role as UserRole,
      status: payload.status as AccountStatus,
    };
  } catch {
    return null;
  }
}

/**
 * Resolves the signed-in user for the current request, or null.
 *
 * Deliberately re-reads the user row rather than trusting the JWT's role and
 * status claims: a suspension or role change must take effect immediately, not
 * whenever the token happens to expire.
 */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const claims = await verifySessionToken(token);
  if (!claims) return null;

  const session = await prisma.session.findUnique({
    where: { id: claims.sid },
    include: { user: { include: { profile: true } } },
  });

  if (
    !session ||
    session.revokedAt ||
    session.expiresAt < new Date() ||
    session.userId !== claims.sub ||
    session.user.deletedAt
  ) {
    return null;
  }

  const { user } = session;
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    status: user.status,
    onboardingStep: user.onboardingStep,
    kycStatus: user.kycStatus,
    countryCode: user.countryCode,
    displayName: user.profile?.displayName ?? null,
    avatarUrl: user.profile?.avatarUrl ?? null,
    sessionId: session.id,
  };
}

export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) throw unauthenticated();
  return user;
}

/** Requires an authenticated account that is actually permitted to use the app. */
export async function requireActiveUser(): Promise<CurrentUser> {
  const user = await requireUser();
  if (user.status === "SUSPENDED" || user.status === "CLOSED") {
    throw forbidden("Your account is not currently able to access this feature.");
  }
  return user;
}

export async function requireStaff(): Promise<CurrentUser> {
  const user = await requireUser();
  if (!isStaff(user.role)) throw forbidden("Staff access required.");
  return user;
}

export async function requirePermission(permission: Permission): Promise<CurrentUser> {
  const user = await requireStaff();
  assertCan(user.role, permission);
  return user;
}

export async function revokeSession(sessionId: string): Promise<void> {
  await prisma.session.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAllSessions(userId: string): Promise<void> {
  await prisma.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/** Client IP, honouring the proxy header chain used in our deployments. */
export async function requestIp(): Promise<string | null> {
  const h = await headers();
  const fwd = h.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return h.get("x-real-ip");
}

export async function requestUserAgent(): Promise<string | null> {
  const h = await headers();
  return h.get("user-agent");
}
