/**
 * Jurisdiction and eligibility rules.
 *
 * Podium is a skill-based rewards product: outcomes are determined by player
 * performance measured against verified match data, not by chance. That
 * distinction is what the architecture here exists to defend — every control
 * below is designed so a regulator or counsel can be shown, per market, exactly
 * which gate applied and why.
 *
 * The defaults in this file are conservative engineering defaults, not legal
 * advice, and they are deliberately overridable per market from the database
 * (`JurisdictionRule`) so counsel can change posture without a code deploy.
 */

export type JurisdictionPolicy = {
  countryCode: string;
  regionCode?: string | null;
  /** Whether the product is offered at all. */
  allowed: boolean;
  minAge: number;
  /** Whether paid-entry challenges are offered, vs free play only. */
  paidPlayAllowed: boolean;
  kycRequiredForPlay: boolean;
  /** Cumulative winnings/withdrawals above which KYC is mandatory. */
  kycThresholdCents: bigint;
  maxDailyEntryCents: bigint;
  note?: string;
};

/**
 * Shipped defaults. Markets absent from this map fall back to
 * `RESTRICTED_DEFAULT` — closed until explicitly opened, which is the correct
 * failure direction for a regulated product.
 */
export const DEFAULT_POLICIES: Record<string, Omit<JurisdictionPolicy, "countryCode">> = {
  GB: { allowed: true, minAge: 18, paidPlayAllowed: true, kycRequiredForPlay: false, kycThresholdCents: 25_000n, maxDailyEntryCents: 50_000n },
  IE: { allowed: true, minAge: 18, paidPlayAllowed: true, kycRequiredForPlay: false, kycThresholdCents: 25_000n, maxDailyEntryCents: 50_000n },
  CA: { allowed: true, minAge: 19, paidPlayAllowed: true, kycRequiredForPlay: false, kycThresholdCents: 50_000n, maxDailyEntryCents: 50_000n, note: "Province-level review required; QC excluded pending counsel." },
  AU: { allowed: true, minAge: 18, paidPlayAllowed: true, kycRequiredForPlay: true, kycThresholdCents: 20_000n, maxDailyEntryCents: 40_000n },
  NZ: { allowed: true, minAge: 18, paidPlayAllowed: true, kycRequiredForPlay: false, kycThresholdCents: 30_000n, maxDailyEntryCents: 40_000n },
  DE: { allowed: true, minAge: 18, paidPlayAllowed: true, kycRequiredForPlay: true, kycThresholdCents: 20_000n, maxDailyEntryCents: 30_000n },
  FR: { allowed: true, minAge: 18, paidPlayAllowed: true, kycRequiredForPlay: true, kycThresholdCents: 20_000n, maxDailyEntryCents: 30_000n },
  ES: { allowed: true, minAge: 18, paidPlayAllowed: true, kycRequiredForPlay: true, kycThresholdCents: 20_000n, maxDailyEntryCents: 30_000n },
  NL: { allowed: true, minAge: 18, paidPlayAllowed: true, kycRequiredForPlay: true, kycThresholdCents: 20_000n, maxDailyEntryCents: 30_000n },
  SE: { allowed: true, minAge: 18, paidPlayAllowed: true, kycRequiredForPlay: true, kycThresholdCents: 20_000n, maxDailyEntryCents: 30_000n },
  US: { allowed: true, minAge: 18, paidPlayAllowed: true, kycRequiredForPlay: false, kycThresholdCents: 60_000n, maxDailyEntryCents: 50_000n, note: "State-level rules apply; see US_STATE_OVERRIDES." },
  ZA: { allowed: true, minAge: 18, paidPlayAllowed: true, kycRequiredForPlay: false, kycThresholdCents: 30_000n, maxDailyEntryCents: 30_000n },
  BR: { allowed: true, minAge: 18, paidPlayAllowed: true, kycRequiredForPlay: true, kycThresholdCents: 20_000n, maxDailyEntryCents: 25_000n },
};

/**
 * US states where paid-entry skill contests carry meaningful legal ambiguity.
 * Free play stays available; paid entry is switched off pending counsel.
 */
export const US_STATE_OVERRIDES: Record<string, Partial<JurisdictionPolicy>> = {
  WA: { paidPlayAllowed: false, note: "Paid entry disabled pending Washington state review." },
  ID: { paidPlayAllowed: false, note: "Paid entry disabled pending Idaho state review." },
  AZ: { minAge: 21 },
  IA: { minAge: 21 },
  LA: { minAge: 21 },
  AL: { paidPlayAllowed: false, note: "Paid entry disabled pending Alabama state review." },
  AR: { paidPlayAllowed: false, note: "Paid entry disabled pending Arkansas state review." },
  DE: { paidPlayAllowed: false, note: "Paid entry disabled pending Delaware state review." },
  MT: { paidPlayAllowed: false, note: "Paid entry disabled pending Montana state review." },
};

export const RESTRICTED_DEFAULT: Omit<JurisdictionPolicy, "countryCode"> = {
  allowed: false,
  minAge: 18,
  paidPlayAllowed: false,
  kycRequiredForPlay: true,
  kycThresholdCents: 0n,
  maxDailyEntryCents: 0n,
  note: "This market has not been opened yet.",
};

export function resolveDefaultPolicy(countryCode: string, regionCode?: string | null): JurisdictionPolicy {
  const country = countryCode.toUpperCase();
  const base = DEFAULT_POLICIES[country] ?? RESTRICTED_DEFAULT;
  const policy: JurisdictionPolicy = { countryCode: country, regionCode: regionCode ?? null, ...base };

  if (country === "US" && regionCode) {
    const override = US_STATE_OVERRIDES[regionCode.toUpperCase()];
    if (override) Object.assign(policy, override);
  }
  if (country === "CA" && regionCode?.toUpperCase() === "QC") {
    policy.paidPlayAllowed = false;
    policy.note = "Paid entry disabled in Quebec pending review.";
  }
  return policy;
}

/** Markets shown in the sign-up country selector. */
export const SUPPORTED_COUNTRIES: { code: string; name: string; flag: string }[] = [
  { code: "GB", name: "United Kingdom", flag: "🇬🇧" },
  { code: "IE", name: "Ireland", flag: "🇮🇪" },
  { code: "US", name: "United States", flag: "🇺🇸" },
  { code: "CA", name: "Canada", flag: "🇨🇦" },
  { code: "AU", name: "Australia", flag: "🇦🇺" },
  { code: "NZ", name: "New Zealand", flag: "🇳🇿" },
  { code: "DE", name: "Germany", flag: "🇩🇪" },
  { code: "FR", name: "France", flag: "🇫🇷" },
  { code: "ES", name: "Spain", flag: "🇪🇸" },
  { code: "NL", name: "Netherlands", flag: "🇳🇱" },
  { code: "SE", name: "Sweden", flag: "🇸🇪" },
  { code: "ZA", name: "South Africa", flag: "🇿🇦" },
  { code: "BR", name: "Brazil", flag: "🇧🇷" },
];

export const US_STATES: { code: string; name: string }[] = [
  ["AL","Alabama"],["AK","Alaska"],["AZ","Arizona"],["AR","Arkansas"],["CA","California"],
  ["CO","Colorado"],["CT","Connecticut"],["DE","Delaware"],["FL","Florida"],["GA","Georgia"],
  ["HI","Hawaii"],["ID","Idaho"],["IL","Illinois"],["IN","Indiana"],["IA","Iowa"],
  ["KS","Kansas"],["KY","Kentucky"],["LA","Louisiana"],["ME","Maine"],["MD","Maryland"],
  ["MA","Massachusetts"],["MI","Michigan"],["MN","Minnesota"],["MS","Mississippi"],["MO","Missouri"],
  ["MT","Montana"],["NE","Nebraska"],["NV","Nevada"],["NH","New Hampshire"],["NJ","New Jersey"],
  ["NM","New Mexico"],["NY","New York"],["NC","North Carolina"],["ND","North Dakota"],["OH","Ohio"],
  ["OK","Oklahoma"],["OR","Oregon"],["PA","Pennsylvania"],["RI","Rhode Island"],["SC","South Carolina"],
  ["SD","South Dakota"],["TN","Tennessee"],["TX","Texas"],["UT","Utah"],["VT","Vermont"],
  ["VA","Virginia"],["WA","Washington"],["WV","West Virginia"],["WI","Wisconsin"],["WY","Wyoming"],
].map(([code, name]) => ({ code, name }));

export const CA_PROVINCES: { code: string; name: string }[] = [
  ["AB","Alberta"],["BC","British Columbia"],["MB","Manitoba"],["NB","New Brunswick"],
  ["NL","Newfoundland and Labrador"],["NS","Nova Scotia"],["ON","Ontario"],["PE","Prince Edward Island"],
  ["QC","Quebec"],["SK","Saskatchewan"],
].map(([code, name]) => ({ code, name }));

export function regionsFor(countryCode: string): { code: string; name: string }[] {
  if (countryCode === "US") return US_STATES;
  if (countryCode === "CA") return CA_PROVINCES;
  return [];
}

export const TERMS_VERSION = "2026-01-15";
export const PRIVACY_VERSION = "2026-01-15";

/** How long dispute evidence is retained before scheduled deletion. */
export const EVIDENCE_RETENTION_DAYS = 540;

/** Minimum account age before a first withdrawal is permitted. */
export const WITHDRAWAL_MIN_ACCOUNT_AGE_HOURS = 24;

export function ageFrom(dateOfBirth: Date, now = new Date()): number {
  let age = now.getFullYear() - dateOfBirth.getFullYear();
  const m = now.getMonth() - dateOfBirth.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < dateOfBirth.getDate())) age -= 1;
  return age;
}
