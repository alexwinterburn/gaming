import { describe, expect, it } from "vitest";
import {
  ageFrom,
  DEFAULT_POLICIES,
  regionsFor,
  resolveDefaultPolicy,
  RESTRICTED_DEFAULT,
  SUPPORTED_COUNTRIES,
  US_STATE_OVERRIDES,
} from "@/lib/compliance/rules";
import { assessRisk, levelFor } from "@/lib/fraud/engine";
import { can, isStaff, permissionsFor, roleRank } from "@/lib/auth/rbac";
import { checkPasswordStrength } from "@/lib/auth/password";

describe("age", () => {
  it("computes age from a date of birth", () => {
    const now = new Date("2026-06-15T00:00:00Z");
    expect(ageFrom(new Date("2000-06-15"), now)).toBe(26);
    expect(ageFrom(new Date("2000-06-16"), now)).toBe(25);
    expect(ageFrom(new Date("2000-12-31"), now)).toBe(25);
  });
});

describe("jurisdiction policy", () => {
  it("closes any market that has not been explicitly opened", () => {
    const policy = resolveDefaultPolicy("ZZ");
    expect(policy.allowed).toBe(false);
    expect(policy.paidPlayAllowed).toBe(false);
    expect(policy).toMatchObject({ ...RESTRICTED_DEFAULT, countryCode: "ZZ", regionCode: null });
  });

  it("opens the configured markets", () => {
    expect(resolveDefaultPolicy("GB").allowed).toBe(true);
    expect(resolveDefaultPolicy("GB").minAge).toBe(18);
    expect(resolveDefaultPolicy("CA").minAge).toBe(19);
  });

  it("applies US state overrides that disable paid entry", () => {
    const wa = resolveDefaultPolicy("US", "WA");
    expect(wa.allowed).toBe(true);
    expect(wa.paidPlayAllowed).toBe(false);
    expect(wa.note).toBeTruthy();
  });

  it("applies US state overrides that raise the minimum age", () => {
    expect(resolveDefaultPolicy("US", "AZ").minAge).toBe(21);
    expect(resolveDefaultPolicy("US", "CA").minAge).toBe(18);
  });

  it("disables paid entry in Quebec", () => {
    const qc = resolveDefaultPolicy("CA", "QC");
    expect(qc.paidPlayAllowed).toBe(false);
    expect(resolveDefaultPolicy("CA", "ON").paidPlayAllowed).toBe(true);
  });

  it("normalises the country code", () => {
    expect(resolveDefaultPolicy("gb").countryCode).toBe("GB");
  });

  it("keeps every advertised country actually configured", () => {
    for (const country of SUPPORTED_COUNTRIES) {
      expect(DEFAULT_POLICIES[country.code], `${country.code} missing a policy`).toBeDefined();
      expect(resolveDefaultPolicy(country.code).allowed).toBe(true);
    }
  });

  it("offers regions only where sub-national rules exist", () => {
    expect(regionsFor("US").length).toBeGreaterThan(40);
    expect(regionsFor("CA").length).toBeGreaterThan(5);
    expect(regionsFor("GB")).toHaveLength(0);
  });

  it("keeps every state override referencing a real state", () => {
    const codes = new Set(regionsFor("US").map((s) => s.code));
    for (const code of Object.keys(US_STATE_OVERRIDES)) {
      expect(codes.has(code), `${code} is not a US state`).toBe(true);
    }
  });
});

describe("risk engine", () => {
  it("returns a clean assessment for a normal account", () => {
    const result = assessRisk({
      sharedDeviceAccounts: 1,
      distinctIps24h: 2,
      accountAgeHours: 2000,
    });
    expect(result.score).toBe(0);
    expect(result.level).toBe("LOW");
    expect(result.requiresManualReview).toBe(false);
    expect(result.findings).toHaveLength(0);
  });

  it("flags multi-accounting on a shared device", () => {
    const result = assessRisk({ sharedDeviceAccounts: 4 });
    expect(result.findings.some((f) => f.type === "DUPLICATE_ACCOUNT")).toBe(true);
    expect(result.requiresManualReview).toBe(true);
  });

  it("flags performance far outside the player's own baseline", () => {
    const result = assessRisk({ performanceZScore: 5.5 });
    const finding = result.findings.find((f) => f.type === "IMPOSSIBLE_PERFORMANCE");
    expect(finding).toBeDefined();
    expect(finding!.severity).toBe("CRITICAL");
  });

  it("does not flag a merely good game", () => {
    expect(assessRisk({ performanceZScore: 2.5 }).findings).toHaveLength(0);
  });

  it("flags rapid deposit-to-withdrawal turnaround", () => {
    const result = assessRisk({ depositToWithdrawalHours: 0.5 });
    expect(result.findings.some((f) => f.type === "RAPID_WITHDRAWAL")).toBe(true);
  });

  it("flags a fast rating climb on a young account as smurfing", () => {
    const result = assessRisk({ ratingVelocity: 400, accountAgeHours: 100 });
    expect(result.findings.some((f) => f.type === "SMURFING")).toBe(true);
  });

  it("does not call a veteran's improvement smurfing", () => {
    const result = assessRisk({ ratingVelocity: 400, accountAgeHours: 5000 });
    expect(result.findings.some((f) => f.type === "SMURFING")).toBe(false);
  });

  it("compounds signals with diminishing returns", () => {
    const single = assessRisk({ sharedDeviceAccounts: 3 });
    const many = assessRisk({
      sharedDeviceAccounts: 3,
      distinctIps24h: 8,
      vpnOrProxy: true,
      failedPayments24h: 4,
    });
    expect(many.score).toBeGreaterThan(single.score);
    // Five medium signals must not outrank one critical one purely by addition.
    const sum = many.findings.reduce((a, f) => a + f.score, 0);
    expect(many.score).toBeLessThan(sum);
  });

  it("caps the score at 100", () => {
    const result = assessRisk({
      sharedDeviceAccounts: 10,
      distinctIps24h: 30,
      vpnOrProxy: true,
      geoMismatch: true,
      performanceZScore: 8,
      antiCheatScore: 0.95,
      depositToWithdrawalHours: 0.2,
      failedPayments24h: 12,
      repeatOpponentEntries: 15,
      ratingVelocity: 600,
      accountAgeHours: 48,
      sharedPaymentAccounts: 5,
    });
    expect(result.score).toBeLessThanOrEqual(100);
    expect(result.level).toBe("CRITICAL");
  });

  it("maps scores to levels at the documented thresholds", () => {
    expect(levelFor(0)).toBe("LOW");
    expect(levelFor(25)).toBe("MEDIUM");
    expect(levelFor(50)).toBe("HIGH");
    expect(levelFor(80)).toBe("CRITICAL");
  });
});

describe("rbac", () => {
  it("gives players no staff permissions", () => {
    expect(permissionsFor("PLAYER")).toHaveLength(0);
    expect(isStaff("PLAYER")).toBe(false);
    expect(isStaff("PARTNER")).toBe(false);
  });

  it("lets support read but not approve payouts", () => {
    expect(can("SUPPORT", "user.read")).toBe(true);
    expect(can("SUPPORT", "payout.approve")).toBe(false);
    expect(can("SUPPORT", "wallet.adjust")).toBe(false);
  });

  it("lets admins approve payouts and adjust wallets", () => {
    expect(can("ADMIN", "payout.approve")).toBe(true);
    expect(can("ADMIN", "wallet.adjust")).toBe(true);
  });

  it("reserves impersonation and settings for super admins", () => {
    expect(can("ADMIN", "user.impersonate")).toBe(false);
    expect(can("SUPER_ADMIN", "user.impersonate")).toBe(true);
    expect(can("SUPER_ADMIN", "settings.manage")).toBe(true);
  });

  it("makes each role inherit everything below it", () => {
    const support = permissionsFor("SUPPORT");
    const admin = permissionsFor("ADMIN");
    const superAdmin = permissionsFor("SUPER_ADMIN");
    for (const p of support) expect(admin).toContain(p);
    for (const p of admin) expect(superAdmin).toContain(p);
  });

  it("orders roles consistently", () => {
    expect(roleRank("PLAYER")).toBeLessThan(roleRank("SUPPORT"));
    expect(roleRank("SUPPORT")).toBeLessThan(roleRank("ADMIN"));
    expect(roleRank("ADMIN")).toBeLessThan(roleRank("SUPER_ADMIN"));
  });
});

describe("password strength", () => {
  it("rejects short passwords", () => {
    const result = checkPasswordStrength("Ab1cdef");
    expect(result.ok).toBe(false);
    expect(result.issues.join(" ")).toMatch(/10 characters/);
  });

  it("requires mixed case and a digit", () => {
    expect(checkPasswordStrength("alllowercase1").ok).toBe(false);
    expect(checkPasswordStrength("ALLUPPERCASE1").ok).toBe(false);
    expect(checkPasswordStrength("NoDigitsHere").ok).toBe(false);
  });

  it("accepts a reasonable password", () => {
    const result = checkPasswordStrength("PodiumDemo2026!");
    expect(result.ok).toBe(true);
    expect(result.score).toBeGreaterThanOrEqual(3);
  });

  it("rejects common passwords even when they satisfy the rules", () => {
    expect(checkPasswordStrength("Password1").ok).toBe(false);
  });

  it("scores longer passwords higher", () => {
    const short = checkPasswordStrength("Abcdefgh12");
    const long = checkPasswordStrength("Abcdefgh12345678!");
    expect(long.score).toBeGreaterThan(short.score);
  });
});
