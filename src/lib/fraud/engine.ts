import type { FraudFlagType, RiskLevel } from "@prisma/client";
import { clamp } from "../utils";

/**
 * Risk scoring.
 *
 * A pure, deterministic rule engine over signals gathered elsewhere. Kept
 * side-effect free so it can be unit-tested exhaustively and so the same rules
 * can be replayed over historical data when tuning thresholds.
 *
 * Scores are 0–100. The engine never blocks anything by itself; it emits
 * findings that the verification and withdrawal flows act on.
 */

export type RiskSignals = {
  /** Accounts sharing this user's device fingerprint. */
  sharedDeviceAccounts?: number;
  /** Distinct countries seen for this user in the trailing window. */
  distinctCountries?: number;
  /** Distinct IPs in the last 24h. */
  distinctIps24h?: number;
  vpnOrProxy?: boolean;
  /** Country from IP geolocation differs from declared country. */
  geoMismatch?: boolean;
  /** Hours between first deposit and first withdrawal request. */
  depositToWithdrawalHours?: number;
  /** Ratio of withdrawals to deposits, lifetime. */
  withdrawalRatio?: number;
  /** Match stats more than this many std devs above the player's benchmark. */
  performanceZScore?: number;
  /** Publisher/anti-cheat partner signal, 0..1. */
  antiCheatScore?: number;
  /** Entries against the same opponent in the trailing window. */
  repeatOpponentEntries?: number;
  /** Accounts sharing a payment instrument. */
  sharedPaymentAccounts?: number;
  /** Failed payment attempts in 24h. */
  failedPayments24h?: number;
  /** Account age in hours. */
  accountAgeHours?: number;
  /** Matches submitted in the last hour. */
  submissionsLastHour?: number;
  /** Rating gained in the trailing window (smurf detection). */
  ratingVelocity?: number;
};

export type RiskFinding = {
  type: FraudFlagType;
  severity: RiskLevel;
  score: number;
  title: string;
  detail: string;
  evidence: Record<string, unknown>;
};

export type RiskAssessment = {
  score: number;
  level: RiskLevel;
  findings: RiskFinding[];
  /** True when a human must look before money moves. */
  requiresManualReview: boolean;
};

type Rule = {
  type: FraudFlagType;
  evaluate(s: RiskSignals): Omit<RiskFinding, "type"> | null;
};

const RULES: Rule[] = [
  {
    type: "DUPLICATE_ACCOUNT",
    evaluate: (s) => {
      const n = s.sharedDeviceAccounts ?? 0;
      if (n < 2) return null;
      const severity: RiskLevel = n >= 4 ? "CRITICAL" : n >= 3 ? "HIGH" : "MEDIUM";
      return {
        severity,
        score: Math.min(40, n * 12),
        title: "Multiple accounts on one device",
        detail: `${n} accounts share this device fingerprint. Multi-accounting is the most common route to abusing per-account entry limits and welcome credit.`,
        evidence: { sharedDeviceAccounts: n },
      };
    },
  },
  {
    type: "DEVICE_SHARING",
    evaluate: (s) => {
      const n = s.sharedPaymentAccounts ?? 0;
      if (n < 2) return null;
      return {
        severity: n >= 3 ? "HIGH" : "MEDIUM",
        score: Math.min(35, n * 12),
        title: "Shared payment instrument",
        detail: `${n} accounts have used the same payment instrument.`,
        evidence: { sharedPaymentAccounts: n },
      };
    },
  },
  {
    type: "IP_ANOMALY",
    evaluate: (s) => {
      const ips = s.distinctIps24h ?? 0;
      if (ips < 5) return null;
      return {
        severity: ips >= 12 ? "HIGH" : "MEDIUM",
        score: Math.min(25, ips * 2),
        title: "Unusual IP churn",
        detail: `${ips} distinct IP addresses in 24 hours. Consistent with proxy rotation or a shared/automated account.`,
        evidence: { distinctIps24h: ips },
      };
    },
  },
  {
    type: "GEO_MISMATCH",
    evaluate: (s) => {
      if (!s.geoMismatch) return null;
      return {
        severity: "HIGH",
        score: 30,
        title: "Location does not match declared country",
        detail:
          "Connection geolocation differs from the country on file. Jurisdiction rules are applied from the declared country, so this needs resolving before payout.",
        evidence: { geoMismatch: true, distinctCountries: s.distinctCountries },
      };
    },
  },
  {
    type: "VPN_DETECTED",
    evaluate: (s) => {
      if (!s.vpnOrProxy) return null;
      return {
        severity: "MEDIUM",
        score: 18,
        title: "VPN or proxy detected",
        detail:
          "Traffic is arriving via an anonymising network. Not conclusive on its own — many players use a VPN routinely — but it blocks jurisdiction verification.",
        evidence: { vpnOrProxy: true },
      };
    },
  },
  {
    type: "IMPOSSIBLE_PERFORMANCE",
    evaluate: (s) => {
      const z = s.performanceZScore ?? 0;
      if (z < 3) return null;
      const severity: RiskLevel = z >= 5 ? "CRITICAL" : z >= 4 ? "HIGH" : "MEDIUM";
      return {
        severity,
        score: Math.min(45, Math.round(z * 9)),
        title: "Performance far outside personal baseline",
        detail: `Submitted stats are ${z.toFixed(1)} standard deviations above this player's own benchmark. Genuine breakout games happen; this threshold is set so they get reviewed rather than auto-paid.`,
        evidence: { performanceZScore: z },
      };
    },
  },
  {
    type: "ANTICHEAT_SIGNAL",
    evaluate: (s) => {
      const a = s.antiCheatScore ?? 0;
      if (a < 0.4) return null;
      return {
        severity: a >= 0.8 ? "CRITICAL" : a >= 0.6 ? "HIGH" : "MEDIUM",
        score: Math.round(a * 50),
        title: "Anti-cheat risk signal",
        detail: `Third-party anti-cheat integration returned a risk score of ${a.toFixed(2)}.`,
        evidence: { antiCheatScore: a },
      };
    },
  },
  {
    type: "RAPID_WITHDRAWAL",
    evaluate: (s) => {
      const hours = s.depositToWithdrawalHours;
      if (hours === undefined || hours > 6) return null;
      return {
        severity: hours <= 1 ? "HIGH" : "MEDIUM",
        score: hours <= 1 ? 28 : 16,
        title: "Deposit-to-withdrawal turnaround",
        detail: `Withdrawal requested ${hours.toFixed(1)}h after deposit with little play in between — a classic money-movement pattern.`,
        evidence: { depositToWithdrawalHours: hours },
      };
    },
  },
  {
    type: "PAYMENT_RISK",
    evaluate: (s) => {
      const failed = s.failedPayments24h ?? 0;
      if (failed < 3) return null;
      return {
        severity: failed >= 6 ? "HIGH" : "MEDIUM",
        score: Math.min(30, failed * 5),
        title: "Repeated payment failures",
        detail: `${failed} failed payment attempts in 24 hours, consistent with card testing.`,
        evidence: { failedPayments24h: failed },
      };
    },
  },
  {
    type: "COLLUSION",
    evaluate: (s) => {
      const n = s.repeatOpponentEntries ?? 0;
      if (n < 4) return null;
      return {
        severity: n >= 8 ? "HIGH" : "MEDIUM",
        score: Math.min(32, n * 4),
        title: "Repeated head-to-head pairing",
        detail: `Matched against the same opponent ${n} times recently. Worth checking for result-trading between linked accounts.`,
        evidence: { repeatOpponentEntries: n },
      };
    },
  },
  {
    type: "SMURFING",
    evaluate: (s) => {
      const v = s.ratingVelocity ?? 0;
      const age = s.accountAgeHours ?? Number.POSITIVE_INFINITY;
      if (v < 200 || age > 336) return null;
      return {
        severity: v >= 350 ? "HIGH" : "MEDIUM",
        score: Math.min(30, Math.round(v / 12)),
        title: "Rapid rating climb on a new account",
        detail: `Rating rose ${Math.round(v)} points on an account ${Math.round(age)}h old — the signature of an experienced player sandbagging early benchmarks.`,
        evidence: { ratingVelocity: v, accountAgeHours: age },
      };
    },
  },
];

const LEVEL_THRESHOLDS: [RiskLevel, number][] = [
  ["CRITICAL", 70],
  ["HIGH", 45],
  ["MEDIUM", 20],
  ["LOW", 0],
];

export function levelFor(score: number): RiskLevel {
  for (const [level, floor] of LEVEL_THRESHOLDS) {
    if (score >= floor) return level;
  }
  return "LOW";
}

export function assessRisk(signals: RiskSignals): RiskAssessment {
  const findings: RiskFinding[] = [];

  for (const rule of RULES) {
    const result = rule.evaluate(signals);
    if (result) findings.push({ type: rule.type, ...result });
  }

  // Findings compound but with diminishing returns: five medium signals should
  // not outrank one critical one purely by addition.
  const sorted = [...findings].sort((a, b) => b.score - a.score);
  const score = clamp(
    Math.round(sorted.reduce((acc, f, i) => acc + f.score * Math.pow(0.72, i), 0)),
    0,
    100,
  );

  const level = levelFor(score);
  const requiresManualReview =
    level === "HIGH" ||
    level === "CRITICAL" ||
    findings.some((f) => f.severity === "HIGH" || f.severity === "CRITICAL");

  return { score, level, findings, requiresManualReview };
}
