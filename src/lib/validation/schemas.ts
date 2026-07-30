import { z } from "zod";

/**
 * Request validation.
 *
 * Every API boundary parses through one of these. Nothing untrusted reaches a
 * service function un-narrowed, and the error messages are written to be shown
 * to a player, not to a developer.
 */

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "Enter your email address.")
  .max(254)
  .email("That doesn't look like a valid email address.");

export const passwordSchema = z
  .string()
  .min(10, "Use at least 10 characters.")
  .max(200, "That password is too long.")
  .regex(/[a-z]/, "Include a lowercase letter.")
  .regex(/[A-Z]/, "Include an uppercase letter.")
  .regex(/[0-9]/, "Include a number.");

export const displayNameSchema = z
  .string()
  .trim()
  .min(3, "Pick a name with at least 3 characters.")
  .max(24, "Keep it under 24 characters.")
  .regex(/^[A-Za-z0-9_.-]+$/, "Letters, numbers, dots, dashes and underscores only.");

export const countryCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .length(2, "Select your country.");

export const signUpSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: displayNameSchema,
  dateOfBirth: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter your date of birth as YYYY-MM-DD.")
    .refine((v) => {
      const d = new Date(v);
      return !Number.isNaN(d.getTime()) && d < new Date() && d > new Date("1900-01-01");
    }, "Enter a valid date of birth."),
  countryCode: countryCodeSchema,
  regionCode: z.string().trim().toUpperCase().max(8).optional().or(z.literal("")),
  acceptTerms: z.literal(true, { message: "You must accept the terms to continue." }),
  confirmAge: z.literal(true, { message: "You must confirm you meet the minimum age." }),
  marketingOptIn: z.boolean().optional().default(false),
  referralCode: z.string().trim().toUpperCase().max(16).optional().or(z.literal("")),
});

export const signInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Enter your password."),
});

export const profileUpdateSchema = z.object({
  displayName: displayNameSchema.optional(),
  bio: z.string().trim().max(280, "Keep your bio under 280 characters.").optional(),
  city: z.string().trim().max(64).optional(),
  timezone: z.string().trim().max(64).optional(),
  avatarUrl: z.string().url("Enter a valid image URL.").max(500).optional().or(z.literal("")),
  marketingOptIn: z.boolean().optional(),
  pushOptIn: z.boolean().optional(),
  preferredGameId: z.string().cuid().optional().or(z.literal("")),
  depositLimitDaily: z.number().int().nonnegative().max(1_000_000).optional(),
  entryLimitDaily: z.number().int().nonnegative().max(1_000_000).optional(),
  sessionLimitMinutes: z.number().int().min(15).max(1440).optional(),
});

export const linkStartSchema = z.object({
  gameId: z.string().cuid("Select a game."),
  handle: z.string().trim().min(2).max(64).optional(),
  platform: z.enum(["pc", "psn", "xbox", "switch"]).optional(),
  region: z.string().trim().max(8).optional(),
});

export const linkCompleteSchema = z.object({
  gameId: z.string().cuid(),
  credential: z.string().trim().min(1, "Enter your game handle or verification code.").max(200),
  state: z.string().max(200).optional(),
  platform: z.enum(["pc", "psn", "xbox", "switch"]).optional(),
  region: z.string().trim().max(8).optional(),
});

export const challengeListSchema = z.object({
  gameId: z.string().cuid().optional(),
  format: z.enum(["BENCHMARK", "HEAD_TO_HEAD", "TOURNAMENT"]).optional(),
  status: z.enum(["OPEN", "LOCKED", "AWAITING_VERIFICATION", "SETTLED"]).optional(),
  difficulty: z.coerce.number().int().min(1).max(5).optional(),
  minEntryFee: z.coerce.number().int().nonnegative().optional(),
  maxEntryFee: z.coerce.number().int().nonnegative().optional(),
  search: z.string().trim().max(80).optional(),
  sort: z.enum(["prize", "entry", "expiring", "newest"]).optional().default("expiring"),
  cursor: z.string().cuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(24),
});

export const objectiveSchema = z
  .object({
    stat: z.string().min(1).max(40),
    op: z.enum(["gte", "lte", "gt", "lt", "eq"]),
    value: z.number().optional(),
    benchmarkMultiplier: z.number().min(0.1).max(5).optional(),
    targetWinProbability: z.number().min(0.01).max(0.95).optional(),
    label: z.string().max(120).optional(),
    weight: z.number().min(0).max(10).optional(),
    optional: z.boolean().optional(),
  })
  // No refinement on target mode: an objective with none of value,
  // benchmarkMultiplier or targetWinProbability set is "price me", and the
  // house model solves it from the challenge's implied hit rate.
  ;

export const createChallengeSchema = z.object({
  gameId: z.string().cuid("Select a game."),
  title: z.string().trim().min(6, "Give it a title.").max(80),
  description: z.string().trim().min(10, "Describe what players need to do.").max(600),
  format: z.enum(["BENCHMARK", "HEAD_TO_HEAD", "TOURNAMENT"]),
  entryFeeCents: z.number().int().min(0).max(50_000, "Entry fees are capped at $500."),
  prizeCents: z.number().int().min(0).max(1_000_000),
  difficulty: z.number().int().min(1).max(5),
  maxEntrants: z.number().int().min(1).max(10_000),
  objectives: z.array(objectiveSchema).min(1, "Add at least one objective.").max(6),
  expiresAt: z.string().datetime("Set a valid expiry."),
  startsAt: z.string().datetime().optional(),
  minSkillRating: z.number().int().min(0).max(4000).optional(),
  maxSkillRating: z.number().int().min(0).max(4000).optional(),
  rakeBps: z.number().int().min(0).max(3000).optional(),
  /** Hit rate the house is pricing for. Objectives are solved to produce it. */
  targetWinProbability: z.number().min(0.01).max(0.95).optional(),
  /** Expected gross margin at that hit rate, in basis points. */
  houseMarginBps: z.number().int().min(0).max(6000).optional(),
  /** Publish despite a negative-margin warning. Requires an explicit choice. */
  overrideEconomics: z.boolean().optional(),
  prizeStructure: z
    .array(z.object({ place: z.number().int().min(1), pct: z.number().int().min(1) }))
    .optional(),
  eligibility: z
    .object({
      allowCountries: z.array(z.string().length(2)).optional(),
      denyCountries: z.array(z.string().length(2)).optional(),
      minAccountAgeHours: z.number().int().min(0).max(8760).optional(),
      requireKyc: z.boolean().optional(),
      minConfidence: z.number().min(0).max(1).optional(),
    })
    .optional(),
});

export const enterChallengeSchema = z.object({
  challengeId: z.string().cuid(),
  deviceFingerprint: z.string().max(128).optional(),
});

export const depositSchema = z.object({
  amountCents: z
    .number()
    .int("Enter a whole amount.")
    .min(500, "The minimum top-up is $5.")
    .max(500_000, "The maximum top-up is $5,000."),
});

export const withdrawalSchema = z.object({
  amountCents: z.number().int().min(1000, "The minimum withdrawal is $10.").max(1_000_000),
  method: z.enum(["bank_transfer", "card", "paypal"]),
  destinationToken: z.string().trim().min(4, "Select a payout destination.").max(200),
  destinationLabel: z.string().trim().max(80).optional(),
  last4: z.string().regex(/^\d{4}$/).optional(),
});

export const submitResultSchema = z.object({
  entryId: z.string().cuid(),
  matchResultId: z.string().cuid().optional(),
  claimedStats: z.record(z.string(), z.number()).optional(),
});

export const evidenceSchema = z.object({
  caseId: z.string().cuid(),
  kind: z.enum(["screenshot", "clip", "api_payload", "webhook_payload"]),
  storageKey: z.string().min(1).max(400),
  mimeType: z.string().max(100).optional(),
  sizeBytes: z.number().int().positive().max(25 * 1024 * 1024).optional(),
  checksum: z.string().max(128).optional(),
});

export const partnerApplicationSchema = z.object({
  displayName: z.string().trim().min(2).max(60),
  handle: z
    .string()
    .trim()
    .min(3, "Handles need at least 3 characters.")
    .max(30)
    .regex(/^[a-z0-9_-]+$/i, "Lowercase letters, numbers, dashes and underscores only."),
  platforms: z
    .array(
      z.object({
        network: z.enum(["twitch", "youtube", "tiktok", "kick", "x", "discord", "instagram"]),
        url: z.string().url("Enter the full channel URL."),
        followers: z.number().int().nonnegative().optional(),
      }),
    )
    .min(1, "Add at least one channel."),
  audienceSize: z.number().int().nonnegative().max(100_000_000),
  note: z.string().trim().max(1000).optional(),
});

export const adminUserStatusSchema = z.object({
  userId: z.string().cuid(),
  status: z.enum(["PENDING", "ACTIVE", "RESTRICTED", "SUSPENDED", "CLOSED"]),
  reason: z.string().trim().min(8, "Give a reason of at least 8 characters."),
});

export const adminKycSchema = z.object({
  userId: z.string().cuid(),
  decision: z.enum(["APPROVED", "REJECTED", "IN_REVIEW"]),
  note: z.string().trim().min(4).max(500),
});

export const adminAdjustSchema = z.object({
  userId: z.string().cuid(),
  amountCents: z.number().int().refine((v) => v !== 0, "Adjustment cannot be zero."),
  reason: z.string().trim().min(8, "Give a reason of at least 8 characters.").max(500),
});

export const adminVerificationDecisionSchema = z.object({
  caseId: z.string().cuid(),
  approved: z.boolean(),
  note: z.string().trim().min(4, "Add a review note.").max(1000),
});

export const adminWithdrawalDecisionSchema = z.object({
  withdrawalId: z.string().cuid(),
  approved: z.boolean(),
  note: z.string().trim().max(1000).optional(),
  reason: z.string().trim().max(1000).optional(),
});

export const adminFraudDecisionSchema = z.object({
  flagId: z.string().cuid(),
  status: z.enum(["CONFIRMED", "DISMISSED", "INVESTIGATING"]),
  resolution: z.string().trim().min(8, "Explain the resolution.").max(1000),
});

export const cmsBlockSchema = z.object({
  key: z.string().trim().min(2).max(80),
  title: z.string().trim().min(2).max(200),
  body: z.string().trim().min(2).max(20_000),
  locale: z.string().max(8).optional(),
  published: z.boolean().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});

export const promoSchema = z.object({
  code: z.string().trim().toUpperCase().min(3).max(24).regex(/^[A-Z0-9_-]+$/),
  name: z.string().trim().min(3).max(80),
  type: z.enum(["DEPOSIT_MATCH", "FREE_ENTRY", "RAKE_FREE", "REFERRAL_BONUS"]),
  description: z.string().trim().min(5).max(500),
  valueCents: z.number().int().nonnegative().max(1_000_000).optional(),
  valueBps: z.number().int().min(0).max(10_000).optional(),
  maxRedemptions: z.number().int().nonnegative().max(1_000_000).optional(),
  perUserLimit: z.number().int().min(1).max(100).optional(),
  startsAt: z.string().datetime().optional(),
  endsAt: z.string().datetime().optional(),
  status: z.enum(["DRAFT", "ACTIVE", "PAUSED", "ENDED"]).optional(),
});

export const jurisdictionRuleSchema = z.object({
  countryCode: countryCodeSchema,
  regionCode: z.string().trim().toUpperCase().max(8).optional().or(z.literal("")),
  allowed: z.boolean(),
  minAge: z.number().int().min(16).max(25),
  paidPlayAllowed: z.boolean(),
  kycRequiredForPlay: z.boolean(),
  kycThresholdCents: z.number().int().nonnegative().max(10_000_000),
  maxDailyEntryCents: z.number().int().nonnegative().max(10_000_000),
  note: z.string().trim().max(500).optional(),
});

export const supportTicketSchema = z.object({
  subject: z.string().trim().min(5, "Give your issue a short title.").max(140),
  category: z.enum(["general", "payments", "verification", "account", "technical", "partner"]),
  body: z.string().trim().min(20, "Tell us what happened in at least 20 characters.").max(4000),
});

export const ticketReplySchema = z.object({
  ticketId: z.string().cuid(),
  body: z.string().trim().min(1).max(4000),
  internal: z.boolean().optional(),
});

export const paginationSchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export const searchSchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.string().max(40).optional(),
  role: z.string().max(20).optional(),
  ...paginationSchema.shape,
});

export type SignUpInput = z.infer<typeof signUpSchema>;
export type SignInInput = z.infer<typeof signInSchema>;
export type CreateChallengeInput = z.infer<typeof createChallengeSchema>;
export type WithdrawalInput = z.infer<typeof withdrawalSchema>;
export type PartnerApplicationInput = z.infer<typeof partnerApplicationSchema>;
