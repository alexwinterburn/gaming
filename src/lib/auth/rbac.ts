import type { UserRole } from "@prisma/client";
import { forbidden } from "../errors";

/**
 * Permission model.
 *
 * Roles are additive and ordered: every role inherits everything below it, and
 * grants are declared per-permission so an audit can answer "who can approve a
 * payout?" by reading one table instead of grepping route handlers.
 */
export type Permission =
  | "user.read"
  | "user.update_status"
  | "user.impersonate"
  | "kyc.review"
  | "wallet.read"
  | "wallet.adjust"
  | "payout.review"
  | "payout.approve"
  | "challenge.read"
  | "challenge.manage"
  | "verification.review"
  | "fraud.read"
  | "fraud.resolve"
  | "partner.review"
  | "promo.manage"
  | "cms.manage"
  | "analytics.read"
  | "support.read"
  | "support.respond"
  | "settings.manage"
  | "audit.read";

const ROLE_ORDER: UserRole[] = ["PLAYER", "PARTNER", "SUPPORT", "ADMIN", "SUPER_ADMIN"];

const GRANTS: Record<UserRole, Permission[]> = {
  PLAYER: [],
  PARTNER: [],
  SUPPORT: [
    "user.read",
    "wallet.read",
    "challenge.read",
    "verification.review",
    "fraud.read",
    "support.read",
    "support.respond",
    "analytics.read",
  ],
  ADMIN: [
    "user.update_status",
    "kyc.review",
    "wallet.adjust",
    "payout.review",
    "payout.approve",
    "challenge.manage",
    "fraud.resolve",
    "partner.review",
    "promo.manage",
    "cms.manage",
    "audit.read",
  ],
  SUPER_ADMIN: ["user.impersonate", "settings.manage"],
};

/** Flattened effective permissions, computed once at module load. */
const EFFECTIVE: Record<UserRole, Set<Permission>> = ROLE_ORDER.reduce(
  (acc, role, idx) => {
    const perms = new Set<Permission>();
    for (let i = 0; i <= idx; i += 1) GRANTS[ROLE_ORDER[i]].forEach((p) => perms.add(p));
    acc[role] = perms;
    return acc;
  },
  {} as Record<UserRole, Set<Permission>>,
);

export function permissionsFor(role: UserRole): Permission[] {
  return [...EFFECTIVE[role]];
}

export function can(role: UserRole, permission: Permission): boolean {
  return EFFECTIVE[role].has(permission);
}

export function canAny(role: UserRole, permissions: Permission[]): boolean {
  return permissions.some((p) => can(role, p));
}

export function assertCan(role: UserRole, permission: Permission): void {
  if (!can(role, permission)) {
    throw forbidden(`Your role (${role}) is not permitted to perform this action.`);
  }
}

/** Anyone who should be able to load /admin at all. */
export function isStaff(role: UserRole): boolean {
  return role === "SUPPORT" || role === "ADMIN" || role === "SUPER_ADMIN";
}

export function roleRank(role: UserRole): number {
  return ROLE_ORDER.indexOf(role);
}
