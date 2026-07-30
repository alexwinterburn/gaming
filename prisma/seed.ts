import "dotenv/config";
import { PrismaClient, type Prisma } from "@prisma/client";
import { hashPassword } from "../src/lib/auth/password";
import { encryptSecret, referralCode } from "../src/lib/crypto";
import { ensureSystemAccounts, ensureWallet, getSystemAccount, getWalletAccounts, postTransaction } from "../src/lib/wallet/ledger";
import { getConnector } from "../src/lib/connectors/registry";
import { getPriors } from "../src/lib/skill/priors";
import { applyMatch, initialState, resolveConfig, tierFor, computeTrend } from "../src/lib/skill/engine";
import {
  resolveObjectives,
  parseObjectives,
  evaluateObjectives,
  jointWinProbability,
} from "../src/lib/challenges/objectives";
import {
  DEFAULT_HOUSE_CONFIG,
  economicsFor,
  probabilityForMargin,
} from "../src/lib/skill/house";
import { refreshAllPriors } from "../src/lib/skill/priors";
import { closeRedis } from "../src/lib/redis";
import { normaliseBenchmarks } from "../src/lib/skill/engine";
import { DEFAULT_POLICIES, TERMS_VERSION, PRIVACY_VERSION } from "../src/lib/compliance/rules";
import { assessRisk } from "../src/lib/fraud/engine";
import type { BenchmarkStats } from "../src/lib/skill/engine";
import type { NormalisedStats } from "../src/lib/connectors/types";

/**
 * Seed script.
 *
 * Produces a database that looks like a product with real usage rather than a
 * fixture dump: every rating is computed by running synthetic match history
 * through the actual rating engine, every balance is the sum of real ledger
 * postings, and settled challenges were graded by the real objective evaluator.
 *
 * Deterministic — re-running gives you the same world.
 */

const prisma = new PrismaClient();

const DEMO_PASSWORD = "PodiumDemo2026!";

// ---------------------------------------------------------------- Games ----

const GAMES: {
  slug: string;
  name: string;
  publisher: string;
  connector: string;
  accentHex: string;
  shortDesc: string;
  platforms: string[];
  statKeys: string[];
  ratingConfig: Record<string, unknown>;
  isBeta?: boolean;
}[] = [
  {
    slug: "valorant",
    name: "Valorant",
    publisher: "Riot Games",
    connector: "riot",
    accentHex: "#FF4655",
    shortDesc: "Tactical 5v5. We rate combat score, K/D and headshot consistency across competitive queues.",
    platforms: ["pc"],
    statKeys: ["kills", "deaths", "assists", "score", "damage", "headshotPct"],
    ratingConfig: {
      statWeights: { kills: 1, deaths: 0.9, assists: 0.4, damage: 0.7, kd: 1.3, headshotPct: 0.6 },
      outcomeWeight: 0.25,
      kFactor: 96,
    },
  },
  {
    slug: "cs2",
    name: "Counter-Strike 2",
    publisher: "Valve",
    connector: "steam",
    accentHex: "#F0A500",
    shortDesc: "Premier and competitive matches. Headshot rate carries more weight here than anywhere else.",
    platforms: ["pc"],
    statKeys: ["kills", "deaths", "assists", "headshotPct", "damage", "score"],
    ratingConfig: {
      statWeights: { kills: 1, deaths: 0.9, assists: 0.3, damage: 0.6, kd: 1.4, headshotPct: 0.9 },
      outcomeWeight: 0.22,
      kFactor: 92,
    },
  },
  {
    slug: "warzone",
    name: "Warzone",
    publisher: "Activision",
    connector: "activision",
    accentHex: "#7BC950",
    shortDesc: "Battle royale and resurgence. Placement and survival time count alongside raw kills.",
    platforms: ["pc", "psn", "xbox"],
    statKeys: ["kills", "deaths", "damage", "survivalSeconds", "accuracy"],
    ratingConfig: {
      statWeights: { kills: 1.2, deaths: 0.5, damage: 0.9, survivalSeconds: 0.6, kd: 1.1 },
      inverseStats: ["deaths", "placement"],
      outcomeWeight: 0.3,
      kFactor: 104,
    },
  },
  {
    slug: "fortnite",
    name: "Fortnite",
    publisher: "Epic Games",
    connector: "epic",
    accentHex: "#2CC4F5",
    shortDesc: "Solos through squads, build and zero build. Eliminations weighted against placement.",
    platforms: ["pc", "psn", "xbox", "switch"],
    statKeys: ["kills", "deaths", "damage", "survivalSeconds", "accuracy"],
    ratingConfig: {
      statWeights: { kills: 1.3, deaths: 0.4, damage: 0.8, survivalSeconds: 0.7, kd: 1 },
      outcomeWeight: 0.32,
      kFactor: 108,
    },
  },
  {
    slug: "league-of-legends",
    name: "League of Legends",
    publisher: "Riot Games",
    connector: "riot-lol",
    accentHex: "#C89B3C",
    shortDesc: "Ranked solo and flex. KDA, damage share and objective participation drive your rating.",
    platforms: ["pc"],
    statKeys: ["kills", "deaths", "assists", "damage", "objectives", "score"],
    ratingConfig: {
      statWeights: { kills: 0.9, deaths: 0.9, assists: 0.8, damage: 0.9, objectives: 0.7, kd: 1 },
      outcomeWeight: 0.35,
      kFactor: 88,
    },
  },
  {
    slug: "apex-legends",
    name: "Apex Legends",
    publisher: "Electronic Arts",
    connector: "ea",
    accentHex: "#DA292A",
    shortDesc: "Trios and ranked. Damage output and survival weighted heavily for squad play.",
    platforms: ["pc", "psn", "xbox"],
    statKeys: ["kills", "deaths", "damage", "survivalSeconds", "assists"],
    ratingConfig: {
      statWeights: { kills: 1.2, deaths: 0.5, damage: 1, survivalSeconds: 0.6, assists: 0.5, kd: 1 },
      outcomeWeight: 0.3,
      kFactor: 100,
    },
    isBeta: true,
  },
];

// ---------------------------------------------------------------- Users ----

type SeedUser = {
  email: string;
  displayName: string;
  country: string;
  region?: string;
  age: number;
  role?: "PLAYER" | "SUPPORT" | "ADMIN" | "SUPER_ADMIN";
  status?: "ACTIVE" | "PENDING" | "RESTRICTED" | "SUSPENDED";
  kyc?: "NOT_STARTED" | "PENDING" | "IN_REVIEW" | "APPROVED";
  games: string[];
  depositCents: number;
  emailVerified?: boolean;
  bio?: string;
  city?: string;
};

const USERS: SeedUser[] = [
  { email: "admin@podium.gg", displayName: "PodiumOps", country: "GB", age: 34, role: "SUPER_ADMIN", kyc: "APPROVED", games: [], depositCents: 0, emailVerified: true },
  { email: "support@podium.gg", displayName: "PodiumHelp", country: "GB", age: 29, role: "SUPPORT", kyc: "APPROVED", games: [], depositCents: 0, emailVerified: true },

  { email: "nova@example.com", displayName: "NovaStrike", country: "GB", age: 24, kyc: "APPROVED", games: ["valorant", "cs2"], depositCents: 15_000, emailVerified: true, bio: "Radiant peek enjoyer. Entry frag or nothing.", city: "Manchester" },
  { email: "kite@example.com", displayName: "Kite", country: "US", region: "CA", age: 27, kyc: "APPROVED", games: ["cs2", "apex-legends"], depositCents: 25_000, emailVerified: true, bio: "AWP main since 1.6.", city: "San Diego" },
  { email: "ember@example.com", displayName: "EmberFall", country: "CA", region: "ON", age: 22, kyc: "APPROVED", games: ["valorant", "league-of-legends"], depositCents: 10_000, emailVerified: true, city: "Toronto" },
  { email: "drift@example.com", displayName: "DriftKing", country: "AU", age: 31, kyc: "APPROVED", games: ["warzone", "fortnite"], depositCents: 20_000, emailVerified: true, bio: "Resurgence only. Sorry not sorry." },
  { email: "vale@example.com", displayName: "ValeSix", country: "DE", age: 26, kyc: "APPROVED", games: ["league-of-legends", "valorant"], depositCents: 12_000, emailVerified: true, city: "Berlin" },
  { email: "rook@example.com", displayName: "RookieNoMore", country: "GB", age: 19, kyc: "PENDING", games: ["fortnite"], depositCents: 5_000, emailVerified: true },
  { email: "sable@example.com", displayName: "SableWraith", country: "IE", age: 28, kyc: "IN_REVIEW", games: ["apex-legends", "warzone"], depositCents: 8_000, emailVerified: true, city: "Dublin" },
  { email: "quill@example.com", displayName: "Quillex", country: "NL", age: 23, kyc: "NOT_STARTED", games: ["cs2"], depositCents: 3_000, emailVerified: false },
  { email: "vex@example.com", displayName: "VexMachina", country: "US", region: "NY", age: 25, status: "RESTRICTED", kyc: "APPROVED", games: ["warzone"], depositCents: 30_000, emailVerified: true, bio: "Under review." },
  { email: "halo@example.com", displayName: "HaloDrop", country: "NZ", age: 21, kyc: "NOT_STARTED", games: ["fortnite", "valorant"], depositCents: 4_000, emailVerified: true },
  { email: "creator@example.com", displayName: "ClipFarm", country: "GB", age: 30, kyc: "APPROVED", games: ["valorant"], depositCents: 6_000, emailVerified: true, bio: "Streaming ranked grinds since 2019." },
];

// ----------------------------------------------------------- Challenges ----

type SeedChallenge = {
  game: string;
  title: string;
  description: string;
  format: "BENCHMARK" | "HEAD_TO_HEAD" | "TOURNAMENT";
  entryFee: number;
  prize: number;
  difficulty: number;
  maxEntrants: number;
  objectives: Record<string, unknown>[];
  hoursOpen: number;
  featured?: boolean;
  minRating?: number;
  status?: "OPEN" | "LOCKED" | "SETTLED" | "AWAITING_VERIFICATION";
};

const CHALLENGES: SeedChallenge[] = [
  { game: "valorant", title: "Outfrag Yourself", description: "Beat your own K/D benchmark by 15% in a single competitive match. Your target is calculated from your verified history.", format: "BENCHMARK", entryFee: 500, prize: 2000, difficulty: 3, maxEntrants: 1, objectives: [{ stat: "kd", op: "gte", weight: 1 }], hoursOpen: 48, featured: true },
  { game: "valorant", title: "Headshot Hour", description: "Push your headshot rate 20% above your average. One match, one shot at it.", format: "BENCHMARK", entryFee: 300, prize: 1200, difficulty: 4, maxEntrants: 1, objectives: [{ stat: "headshotPct", op: "gte", benchmarkMultiplier: 1.2, weight: 1 }], hoursOpen: 36 },
  { game: "valorant", title: "Clean Sheet", description: "Beat your kill benchmark while staying under your usual death count. Aggression without the recklessness.", format: "BENCHMARK", entryFee: 1000, prize: 3500, difficulty: 4, maxEntrants: 1, objectives: [{ stat: "kills", op: "gte", benchmarkMultiplier: 1.1, weight: 1 }, { stat: "deaths", op: "lte", benchmarkMultiplier: 0.9, weight: 1 }], hoursOpen: 72, featured: true },
  { game: "valorant", title: "Ascendant Ladder", description: "Weekly leaderboard across every entrant. Ranked on benchmark-relative performance, so brackets don't matter.", format: "TOURNAMENT", entryFee: 500, prize: 15_000, difficulty: 3, maxEntrants: 128, objectives: [{ stat: "kd", op: "gte", benchmarkMultiplier: 1.05, weight: 2 }, { stat: "damage", op: "gte", benchmarkMultiplier: 1.05, weight: 1 }], hoursOpen: 120, featured: true },

  { game: "cs2", title: "Premier Precision", description: "Land your headshot percentage 25% above your benchmark in a Premier match.", format: "BENCHMARK", entryFee: 800, prize: 3000, difficulty: 4, maxEntrants: 1, objectives: [{ stat: "headshotPct", op: "gte", weight: 1 }], hoursOpen: 48, featured: true },
  { game: "cs2", title: "Twenty Up", description: "Twenty kills in a single competitive match. Flat target — no benchmark, just the number.", format: "BENCHMARK", entryFee: 500, prize: 1800, difficulty: 3, maxEntrants: 1, objectives: [{ stat: "kills", op: "gte", value: 20, weight: 1 }], hoursOpen: 24 },
  { game: "cs2", title: "Duel: Damage Kings", description: "Head to head. Highest benchmark-relative damage takes the pot.", format: "HEAD_TO_HEAD", entryFee: 1500, prize: 2700, difficulty: 4, maxEntrants: 2, objectives: [{ stat: "damage", op: "gte", benchmarkMultiplier: 1.1, weight: 1 }], hoursOpen: 24 },
  { game: "cs2", title: "Anubis Grind", description: "Beat your damage benchmark by 10% twice over. For players who trade consistently.", format: "BENCHMARK", entryFee: 200, prize: 700, difficulty: 2, maxEntrants: 1, objectives: [{ stat: "damage", op: "gte", benchmarkMultiplier: 1.1, weight: 1 }], hoursOpen: 60 },

  { game: "warzone", title: "Resurgence Rampage", description: "Beat your kill benchmark by 30% in a Resurgence match. High variance, high reward.", format: "BENCHMARK", entryFee: 1000, prize: 5000, difficulty: 5, maxEntrants: 1, objectives: [{ stat: "kills", op: "gte", weight: 1 }], hoursOpen: 48, featured: true },
  { game: "warzone", title: "Last Squad Standing", description: "Outlast your usual survival time by a quarter. Positioning over aggression.", format: "BENCHMARK", entryFee: 400, prize: 1500, difficulty: 3, maxEntrants: 1, objectives: [{ stat: "survivalSeconds", op: "gte", benchmarkMultiplier: 1.25, weight: 1 }], hoursOpen: 36 },
  { game: "warzone", title: "Damage Dealer", description: "Push 1,800 damage in a single Battle Royale match.", format: "BENCHMARK", entryFee: 600, prize: 2200, difficulty: 3, maxEntrants: 1, objectives: [{ stat: "damage", op: "gte", value: 1800, weight: 1 }], hoursOpen: 48 },
  { game: "warzone", title: "Verdansk Open", description: "Open leaderboard. Top three split the pool, ranked on benchmark-relative performance.", format: "TOURNAMENT", entryFee: 750, prize: 20_000, difficulty: 4, maxEntrants: 256, objectives: [{ stat: "kills", op: "gte", benchmarkMultiplier: 1.1, weight: 2 }, { stat: "survivalSeconds", op: "gte", benchmarkMultiplier: 1, weight: 1 }], hoursOpen: 96, featured: true },

  { game: "fortnite", title: "First Blood Bonus", description: "Beat your elimination benchmark by 20% in any mode. Zero Build counts.", format: "BENCHMARK", entryFee: 300, prize: 1100, difficulty: 3, maxEntrants: 1, objectives: [{ stat: "kills", op: "gte", benchmarkMultiplier: 1.2, weight: 1 }], hoursOpen: 48 },
  { game: "fortnite", title: "Free Entry: Prove It", description: "No entry fee. Beat your own damage benchmark and we'll pay you for it. First challenge is on us.", format: "BENCHMARK", entryFee: 0, prize: 500, difficulty: 2, maxEntrants: 500, objectives: [{ stat: "damage", op: "gte", benchmarkMultiplier: 1.05, weight: 1 }], hoursOpen: 168, featured: true },
  { game: "fortnite", title: "Survivalist", description: "Stay alive 30% longer than your average. Rotate early, fight late.", format: "BENCHMARK", entryFee: 500, prize: 1900, difficulty: 4, maxEntrants: 1, objectives: [{ stat: "survivalSeconds", op: "gte", benchmarkMultiplier: 1.3, weight: 1 }], hoursOpen: 60 },

  { game: "league-of-legends", title: "Carry Threshold", description: "Push your damage-to-champions benchmark up 20% in a ranked game.", format: "BENCHMARK", entryFee: 500, prize: 1800, difficulty: 3, maxEntrants: 1, objectives: [{ stat: "damage", op: "gte", benchmarkMultiplier: 1.2, weight: 1 }], hoursOpen: 72 },
  { game: "league-of-legends", title: "Objective Control", description: "Beat your objective participation benchmark. Dragons, barons, heralds — all count.", format: "BENCHMARK", entryFee: 400, prize: 1400, difficulty: 3, maxEntrants: 1, objectives: [{ stat: "objectives", op: "gte", benchmarkMultiplier: 1.25, weight: 1 }], hoursOpen: 72 },
  { game: "league-of-legends", title: "Rift Royale", description: "Weekly ladder. Ranked on KDA and damage share relative to your own baseline.", format: "TOURNAMENT", entryFee: 300, prize: 8000, difficulty: 3, maxEntrants: 64, objectives: [{ stat: "kills", op: "gte", benchmarkMultiplier: 1.1, weight: 1 }, { stat: "assists", op: "gte", benchmarkMultiplier: 1.1, weight: 1 }], hoursOpen: 120 },

  { game: "apex-legends", title: "Squad Wipe", description: "Beat your damage benchmark by 25% in Trios or Ranked.", format: "BENCHMARK", entryFee: 600, prize: 2400, difficulty: 4, maxEntrants: 1, objectives: [{ stat: "damage", op: "gte", weight: 1 }], hoursOpen: 48 },
  { game: "apex-legends", title: "Elite Bracket", description: "For established players only. Beat your K/D benchmark by 20% — rating floor applies.", format: "BENCHMARK", entryFee: 2000, prize: 8000, difficulty: 5, maxEntrants: 1, objectives: [{ stat: "kd", op: "gte", benchmarkMultiplier: 1.2, weight: 1 }], hoursOpen: 72, minRating: 1150 },
];

// ------------------------------------------------------------------------ //

async function main() {
  console.info("→ Resetting data…");
  await reset();

  console.info("→ Provisioning system ledger accounts…");
  await ensureSystemAccounts(prisma);

  console.info("→ Seeding games…");
  const gameIds = await seedGames();

  console.info("→ Seeding jurisdiction rules…");
  await seedJurisdictions();

  console.info("→ Seeding CMS blocks…");
  await seedCms();

  console.info("→ Seeding users, wallets and deposits…");
  const userIds = await seedUsers();

  console.info("→ Linking game accounts and computing skill ratings…");
  await seedGameAccountsAndRatings(userIds, gameIds);

  console.info("→ Computing population priors…");
  const priorStats = await refreshAllPriors();
  console.info(`   ${priorStats.stats} priors across ${priorStats.games} games`);

  console.info("→ Seeding partners and referrals…");
  await seedPartners(userIds);

  console.info("→ Seeding challenges…");
  const challengeIds = await seedChallenges(gameIds, userIds);

  console.info("→ Seeding entries, verifications and settlements…");
  await seedEntriesAndSettlements(userIds, gameIds, challengeIds);

  console.info("→ Seeding settled history (outcomes sampled from the model)…");
  await seedHistoricalEntries(userIds, gameIds);

  console.info("→ Seeding withdrawals…");
  await seedWithdrawals(userIds);

  console.info("→ Seeding fraud signals…");
  await seedFraud(userIds);

  console.info("→ Seeding support tickets and promotions…");
  await seedSupportAndPromos(userIds);

  console.info("→ Seeding notifications…");
  await seedNotifications(userIds);

  await summarise();
}

async function reset() {
  // Order matters: children before parents.
  await prisma.$transaction([
    prisma.ledgerEntry.deleteMany(),
    prisma.ledgerTransaction.deleteMany(),
    prisma.ledgerAccount.deleteMany(),
    prisma.wallet.deleteMany(),
    prisma.verificationEvidence.deleteMany(),
    prisma.verificationCase.deleteMany(),
    prisma.skillRatingEvent.deleteMany(),
    prisma.matchResult.deleteMany(),
    prisma.skillRating.deleteMany(),
    prisma.challengeEntry.deleteMany(),
    prisma.challenge.deleteMany(),
    prisma.gameAccount.deleteMany(),
    prisma.withdrawalRequest.deleteMany(),
    prisma.fraudFlag.deleteMany(),
    prisma.riskProfile.deleteMany(),
    prisma.referral.deleteMany(),
    prisma.partner.deleteMany(),
    prisma.notification.deleteMany(),
    prisma.ticketMessage.deleteMany(),
    prisma.supportTicket.deleteMany(),
    prisma.deviceFingerprint.deleteMany(),
    prisma.consent.deleteMany(),
    prisma.session.deleteMany(),
    prisma.auditLog.deleteMany(),
    prisma.userProfile.deleteMany(),
    prisma.user.deleteMany(),
    prisma.game.deleteMany(),
    prisma.promoCampaign.deleteMany(),
    prisma.cmsBlock.deleteMany(),
    prisma.jurisdictionRule.deleteMany(),
    prisma.platformSetting.deleteMany(),
    prisma.webhookEvent.deleteMany(),
  ]);
}

async function seedGames(): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const [index, game] of GAMES.entries()) {
    const created = await prisma.game.create({
      data: {
        slug: game.slug,
        name: game.name,
        publisher: game.publisher,
        connector: game.connector,
        accentHex: game.accentHex,
        shortDesc: game.shortDesc,
        platforms: game.platforms,
        statKeys: game.statKeys,
        ratingConfig: game.ratingConfig as Prisma.InputJsonValue,
        isActive: true,
        isBeta: game.isBeta ?? false,
        sortOrder: index,
      },
    });
    ids.set(game.slug, created.id);
  }
  return ids;
}

async function seedJurisdictions() {
  for (const [countryCode, policy] of Object.entries(DEFAULT_POLICIES)) {
    await prisma.jurisdictionRule.create({
      data: {
        countryCode,
        regionCode: null,
        allowed: policy.allowed,
        minAge: policy.minAge,
        paidPlayAllowed: policy.paidPlayAllowed,
        kycRequiredForPlay: policy.kycRequiredForPlay,
        kycThresholdCents: policy.kycThresholdCents,
        maxDailyEntryCents: policy.maxDailyEntryCents,
        note: policy.note ?? null,
      },
    });
  }
  // A sub-national override so the region path is exercised in demo data.
  await prisma.jurisdictionRule.create({
    data: {
      countryCode: "US",
      regionCode: "WA",
      allowed: true,
      minAge: 18,
      paidPlayAllowed: false,
      kycRequiredForPlay: false,
      kycThresholdCents: 60_000n,
      maxDailyEntryCents: 0n,
      note: "Paid entry disabled pending Washington state review.",
    },
  });
}

async function seedCms() {
  const blocks = [
    { key: "home.hero.headline", title: "Home hero headline", body: "Get paid to play at your level." },
    { key: "home.hero.sub", title: "Home hero subtitle", body: "Podium reads your real match history, works out what a good game looks like for you, and pays you when you beat it." },
    { key: "support.sla", title: "Support SLA copy", body: "First response within a few hours on working days. Anything touching your balance jumps the queue." },
    { key: "wallet.fee.note", title: "Fee disclosure", body: "We take 10% of the entry pool on paid challenges. Nothing comes out of your prize, and nothing is deducted on withdrawal." },
  ];
  for (const block of blocks) {
    await prisma.cmsBlock.create({ data: { ...block, published: true } });
  }
}

async function seedUsers(): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const gateway = await getSystemAccount("SYSTEM_PAYMENT_GATEWAY", prisma);

  for (const [index, seed] of USERS.entries()) {
    const dob = new Date();
    dob.setFullYear(dob.getFullYear() - seed.age);
    dob.setMonth((index * 3) % 12);
    // Stagger sign-ups across the last ~5 months so cohorts and retention render.
    const createdAt = new Date(Date.now() - (150 - index * 11) * 86_400_000);

    const user = await prisma.user.create({
      data: {
        email: seed.email,
        passwordHash,
        role: seed.role ?? "PLAYER",
        status: seed.status ?? "ACTIVE",
        statusReason: seed.status === "RESTRICTED" ? "Confirmed risk case: multiple accounts on one device" : null,
        onboardingStep: seed.games.length > 0 ? "COMPLETE" : "PROFILE_COMPLETED",
        dateOfBirth: dob,
        countryCode: seed.country,
        regionCode: seed.region ?? null,
        kycStatus: seed.kyc ?? "NOT_STARTED",
        termsAcceptedAt: createdAt,
        termsVersion: TERMS_VERSION,
        emailVerifiedAt: seed.emailVerified ? createdAt : null,
        createdAt,
        profile: {
          create: {
            displayName: seed.displayName,
            bio: seed.bio ?? null,
            city: seed.city ?? null,
            marketingOptIn: index % 3 !== 0,
            pushOptIn: index % 2 === 0,
          },
        },
      },
    });
    ids.set(seed.email, user.id);

    await prisma.consent.createMany({
      data: [
        { userId: user.id, kind: "terms", version: TERMS_VERSION, createdAt },
        { userId: user.id, kind: "privacy", version: PRIVACY_VERSION, createdAt },
        { userId: user.id, kind: "age", version: "18", createdAt },
        { userId: user.id, kind: "jurisdiction", version: seed.country, createdAt },
      ],
    });

    await prisma.deviceFingerprint.create({
      data: {
        userId: user.id,
        // Two accounts deliberately share a fingerprint to trigger the
        // duplicate-account rule in the risk engine.
        fingerprint: seed.email === "vex@example.com" || seed.email === "quill@example.com"
          ? "fp_shared_demo_device"
          : `fp_${user.id.slice(-12)}`,
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0",
        lastIp: `203.0.113.${(index % 250) + 1}`,
        trusted: index % 4 !== 0,
      },
    });

    await ensureWallet(user.id, prisma);

    if (seed.depositCents > 0) {
      const accounts = await getWalletAccounts(user.id, prisma);
      await postTransaction(
        {
          type: "DEPOSIT",
          description: "Deposit via card",
          idempotencyKey: `deposit:seed_${user.id}`,
          externalRef: `pi_seed_${user.id.slice(-10)}`,
          lines: [
            { accountId: gateway.id, amountCents: -BigInt(seed.depositCents), memo: "Funds received" },
            { accountId: accounts.available, amountCents: BigInt(seed.depositCents), memo: "Deposit" },
          ],
        },
        prisma,
      );
      await prisma.wallet.update({
        where: { id: accounts.walletId },
        data: { lifetimeDepositsCents: BigInt(seed.depositCents) },
      });
    }

    await prisma.auditLog.create({
      data: {
        actorId: user.id,
        action: "auth.signup",
        entityType: "User",
        entityId: user.id,
        summary: `Account created in ${seed.country}`,
        createdAt,
      },
    });
  }

  return ids;
}

/**
 * Links accounts, imports synthetic match history, and runs it through the real
 * rating engine so every rating in the demo is genuinely derived.
 */
async function seedGameAccountsAndRatings(
  userIds: Map<string, string>,
  gameIds: Map<string, string>,
) {
  for (const seed of USERS) {
    for (const gameSlug of seed.games) {
      const userId = userIds.get(seed.email)!;
      const gameId = gameIds.get(gameSlug)!;
      const gameSpec = GAMES.find((g) => g.slug === gameSlug)!;
      const connector = getConnector(gameSpec.connector);

      const linked = await connector.completeLink({
        userId,
        credential: seed.displayName,
        platform: gameSpec.platforms[0],
      });

      const account = await prisma.gameAccount.create({
        data: {
          userId,
          gameId,
          externalId: linked.profile.externalId,
          handle: linked.profile.handle,
          platform: linked.profile.platform ?? "pc",
          region: linked.profile.region ?? "na",
          status: "LINKED",
          verifiedAt: new Date(),
          lastSyncedAt: new Date(),
          accessTokenEnc: linked.accessToken ? encryptSecret(linked.accessToken) : null,
          metadata: (linked.profile.metadata ?? {}) as Prisma.InputJsonValue,
        },
      });

      const { matches } = await connector.fetchMatches({
        externalId: account.externalId,
        limit: 22,
      });
      // Oldest first so the rating walks forward in time correctly.
      const ordered = [...matches].sort((a, b) => a.playedAt.getTime() - b.playedAt.getTime());

      const config = resolveConfig(gameSpec.ratingConfig);
      let state = initialState(config);
      const deltas: number[] = [];

      const rating = await prisma.skillRating.create({
        data: {
          userId,
          gameId,
          rating: state.rating,
          deviation: state.deviation,
          confidence: state.confidence,
          tier: tierFor(state.rating),
          volatility: state.volatility,
          benchmarkStats: {},
        },
      });

      for (const match of ordered) {
        const stored = await prisma.matchResult.create({
          data: {
            gameId,
            gameAccountId: account.id,
            externalMatchId: match.externalMatchId,
            playedAt: match.playedAt,
            durationSeconds: match.durationSeconds,
            mode: match.mode,
            map: match.map ?? null,
            placement: match.placement ?? null,
            won: match.won,
            stats: match.stats as Prisma.InputJsonValue,
            raw: match.raw as Prisma.InputJsonValue,
            source: "CONNECTOR_API",
            trusted: true,
          },
        });

        const update = applyMatch(
          state,
          { stats: match.stats, won: match.won, placement: match.placement, playedAt: match.playedAt },
          config,
        );
        state = update.after;
        deltas.unshift(update.delta);

        await prisma.skillRatingEvent.create({
          data: {
            skillRatingId: rating.id,
            matchResultId: stored.id,
            ratingBefore: update.before.rating,
            ratingAfter: update.after.rating,
            delta: update.delta,
            confidenceBefore: update.before.confidence,
            confidenceAfter: update.after.confidence,
            reasons: update.reasons as unknown as Prisma.InputJsonValue,
            summary: update.summary,
            createdAt: match.playedAt,
          },
        });
      }

      await prisma.skillRating.update({
        where: { id: rating.id },
        data: {
          rating: state.rating,
          deviation: state.deviation,
          confidence: state.confidence,
          volatility: state.volatility,
          matchesRated: state.matchesRated,
          tier: tierFor(state.rating),
          trend: computeTrend(deltas),
          benchmarkStats: state.benchmarks as unknown as Prisma.InputJsonValue,
          lastMatchAt: ordered.at(-1)?.playedAt ?? null,
        },
      });
    }
  }
}

async function seedPartners(userIds: Map<string, string>) {
  const specs = [
    {
      email: "creator@example.com",
      handle: "clipfarm",
      displayName: "ClipFarm",
      status: "APPROVED" as const,
      tier: "CREATOR",
      revShareBps: 1000,
      audienceSize: 48_000,
      platforms: [
        { network: "twitch", url: "https://twitch.tv/clipfarm", followers: 32_000 },
        { network: "youtube", url: "https://youtube.com/@clipfarm", followers: 16_000 },
      ],
    },
    {
      email: "drift@example.com",
      handle: "driftking",
      displayName: "DriftKing",
      status: "APPROVED" as const,
      tier: "COMMUNITY",
      revShareBps: 500,
      audienceSize: 6_200,
      platforms: [{ network: "discord", url: "https://discord.gg/driftking", followers: 6_200 }],
    },
    {
      email: "sable@example.com",
      handle: "sablewraith",
      displayName: "SableWraith",
      status: "IN_REVIEW" as const,
      tier: "CREATOR",
      revShareBps: 1000,
      audienceSize: 12_400,
      platforms: [{ network: "tiktok", url: "https://tiktok.com/@sablewraith", followers: 12_400 }],
    },
  ];

  for (const spec of specs) {
    const userId = userIds.get(spec.email)!;
    const partner = await prisma.partner.create({
      data: {
        userId,
        handle: spec.handle,
        displayName: spec.displayName,
        status: spec.status,
        tier: spec.tier,
        referralCode: referralCode(8),
        platforms: spec.platforms as unknown as Prisma.InputJsonValue,
        audienceSize: spec.audienceSize,
        revShareBps: spec.revShareBps,
        approvedAt: spec.status === "APPROVED" ? new Date() : null,
        campaignSlug: spec.status === "APPROVED" ? spec.handle : null,
        applicationNote: `Community of ${spec.audienceSize.toLocaleString()} across ${spec.platforms.length} platform(s).`,
      },
    });

    if (spec.status === "APPROVED") {
      await prisma.user.update({ where: { id: userId }, data: { role: "PARTNER" } });

      // Attribute a couple of players to each approved partner.
      const referred = ["halo@example.com", "quill@example.com", "rook@example.com"].slice(
        0,
        spec.handle === "clipfarm" ? 2 : 1,
      );
      for (const email of referred) {
        const referredId = userIds.get(email)!;
        const exists = await prisma.referral.findUnique({ where: { referredId } });
        if (exists) continue;
        await prisma.referral.create({
          data: {
            partnerId: partner.id,
            referrerId: userId,
            referredId,
            code: partner.referralCode,
            convertedAt: new Date(),
            firstDepositAt: new Date(),
            rewardCents: 500n,
            rewardPaidAt: new Date(),
            utm: { source: spec.platforms[0].network, medium: "referral" },
          },
        });
      }

      await prisma.partner.update({
        where: { id: partner.id },
        data: {
          lifetimeReferrals: referred.length,
          lifetimeEarnedCents: BigInt(referred.length * 500 + 1_240),
        },
      });
    }
  }
}

async function seedChallenges(
  gameIds: Map<string, string>,
  userIds: Map<string, string>,
): Promise<Map<string, string>> {
  const adminId = userIds.get("admin@podium.gg")!;
  const ids = new Map<string, string>();

  for (const [index, spec] of CHALLENGES.entries()) {
    // Price the challenge the same way the admin console does: the entry/prize
    // ratio and the target margin together imply the hit rate the engine will
    // solve every entrant's target to produce.
    const targetWinProbability =
      spec.entryFee > 0 && spec.prize > 0
        ? Number(
            probabilityForMargin(
              spec.entryFee,
              spec.prize,
              DEFAULT_HOUSE_CONFIG.targetMarginBps,
            ).toFixed(4),
          )
        : null;

    const created = await prisma.challenge.create({
      data: {
        slug: `${spec.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${index}`,
        gameId: gameIds.get(spec.game)!,
        creatorId: adminId,
        title: spec.title,
        description: spec.description,
        format: spec.format,
        status: spec.status ?? "OPEN",
        entryFeeCents: BigInt(spec.entryFee),
        prizeCents: BigInt(spec.prize),
        rakeBps: 1000,
        difficulty: spec.difficulty,
        maxEntrants: spec.maxEntrants,
        entrantCount: 0,
        targetWinProbability,
        houseMarginBps: DEFAULT_HOUSE_CONFIG.targetMarginBps,
        objectives: spec.objectives as Prisma.InputJsonValue,
        prizeStructure:
          spec.format === "TOURNAMENT"
            ? ([
                { place: 1, pct: 5000 },
                { place: 2, pct: 3000 },
                { place: 3, pct: 2000 },
              ] as Prisma.InputJsonValue)
            : [],
        eligibility: spec.minRating ? { minConfidence: 0.5 } : {},
        minSkillRating: spec.minRating ?? null,
        isFeatured: spec.featured ?? false,
        opensAt: new Date(Date.now() - 6 * 3_600_000),
        expiresAt: new Date(Date.now() + spec.hoursOpen * 3_600_000),
      },
    });
    ids.set(spec.title, created.id);
  }

  return ids;
}

/**
 * Creates entries at each lifecycle stage — held, submitted, settled won,
 * settled lost — with real ledger postings and real objective grading.
 */
async function seedEntriesAndSettlements(
  userIds: Map<string, string>,
  gameIds: Map<string, string>,
  challengeIds: Map<string, string>,
) {
  const prizePool = await getSystemAccount("SYSTEM_PRIZE_POOL", prisma);
  const feeAccount = await getSystemAccount("SYSTEM_PLATFORM_FEE", prisma);

  type Plan = { email: string; challenge: string; outcome: "held" | "submitted" | "won" | "lost" };
  const plan: Plan[] = [
    { email: "nova@example.com", challenge: "Outfrag Yourself", outcome: "held" },
    { email: "nova@example.com", challenge: "Premier Precision", outcome: "won" },
    { email: "nova@example.com", challenge: "Clean Sheet", outcome: "submitted" },
    { email: "kite@example.com", challenge: "Twenty Up", outcome: "won" },
    { email: "kite@example.com", challenge: "Duel: Damage Kings", outcome: "held" },
    { email: "kite@example.com", challenge: "Squad Wipe", outcome: "lost" },
    { email: "ember@example.com", challenge: "Headshot Hour", outcome: "held" },
    { email: "ember@example.com", challenge: "Carry Threshold", outcome: "won" },
    { email: "drift@example.com", challenge: "Resurgence Rampage", outcome: "submitted" },
    { email: "drift@example.com", challenge: "Last Squad Standing", outcome: "lost" },
    { email: "drift@example.com", challenge: "First Blood Bonus", outcome: "won" },
    { email: "vale@example.com", challenge: "Objective Control", outcome: "held" },
    { email: "vale@example.com", challenge: "Ascendant Ladder", outcome: "held" },
    { email: "rook@example.com", challenge: "Free Entry: Prove It", outcome: "won" },
    { email: "sable@example.com", challenge: "Squad Wipe", outcome: "submitted" },
    { email: "quill@example.com", challenge: "Anubis Grind", outcome: "lost" },
    { email: "halo@example.com", challenge: "Survivalist", outcome: "held" },
    { email: "creator@example.com", challenge: "Outfrag Yourself", outcome: "won" },
  ];

  for (const item of plan) {
    const userId = userIds.get(item.email);
    const challengeId = challengeIds.get(item.challenge);
    if (!userId || !challengeId) continue;

    const challenge = await prisma.challenge.findUniqueOrThrow({ where: { id: challengeId } });
    const rating = await prisma.skillRating.findUnique({
      where: { userId_gameId: { userId, gameId: challenge.gameId } },
    });
    if (!rating) continue;

    const priors = await getPriors(challenge.gameId);
    const targets = resolveObjectives(
      parseObjectives(challenge.objectives),
      normaliseBenchmarks(rating.benchmarkStats),
      rating.confidence,
      {
        desiredJointProbability: challenge.targetWinProbability ?? undefined,
        priors,
        config: DEFAULT_HOUSE_CONFIG,
      },
    );
    if (targets.some((t) => t.target === null)) continue;

    const modelledWinProbability = jointWinProbability(
      targets,
      DEFAULT_HOUSE_CONFIG.statCorrelation,
    );
    const entryEconomics = economicsFor({
      entryFeeCents: Number(challenge.entryFeeCents),
      prizeCents: Number(challenge.prizeCents),
      winProbability: modelledWinProbability ?? 0,
    });

    const accounts = await getWalletAccounts(userId, prisma);
    const joinedAt = new Date(Date.now() - (2 + plan.indexOf(item)) * 3_600_000);

    const entry = await prisma.challengeEntry.create({
      data: {
        challengeId,
        userId,
        status: "RESERVED",
        entryFeeCents: challenge.entryFeeCents,
        skillRatingAtEntry: rating.rating,
        modelledWinProbability,
        expectedMarginBps: entryEconomics.marginBps,
        targets: targets as unknown as Prisma.InputJsonValue,
        joinedAt,
        ip: "203.0.113.42",
      },
    });
    await prisma.challenge.update({
      where: { id: challengeId },
      data: { entrantCount: { increment: 1 } },
    });

    // Hold the entry fee.
    if (challenge.entryFeeCents > 0n) {
      await postTransaction(
        {
          type: "ENTRY_HOLD",
          description: `Entry — ${challenge.title}`,
          idempotencyKey: `entry-hold:${entry.id}`,
          entryId: entry.id,
          lines: [
            { accountId: accounts.available, amountCents: -challenge.entryFeeCents, memo: "Entry hold" },
            { accountId: accounts.reserved, amountCents: challenge.entryFeeCents, memo: "Reserved for entry" },
          ],
        },
        prisma,
      );
    }

    if (item.outcome === "held") continue;

    // Build an achieved-stats vector that hits or misses the targets on purpose.
    const shouldWin = item.outcome === "won";
    const achieved: NormalisedStats = {};
    for (const target of targets) {
      if (target.target === null) continue;
      const factor = shouldWin ? (target.inverse ? 0.82 : 1.22) : target.inverse ? 1.3 : 0.78;
      achieved[target.stat] = Number((target.target * factor).toFixed(3));
    }
    // Fill in the rest of the player's typical line so the UI has something real.
    for (const [stat, b] of Object.entries((rating.benchmarkStats as BenchmarkStats) ?? {})) {
      if (achieved[stat] === undefined) achieved[stat] = Number(b.mean.toFixed(3));
    }

    const evaluation = evaluateObjectives(targets, achieved);
    const submittedAt = new Date(joinedAt.getTime() + 90 * 60_000);

    const account = await prisma.gameAccount.findUnique({
      where: { userId_gameId: { userId, gameId: challenge.gameId } },
    });
    const match = account
      ? await prisma.matchResult.create({
          data: {
            gameId: challenge.gameId,
            gameAccountId: account.id,
            entryId: entry.id,
            externalMatchId: `settle_${entry.id.slice(-10)}`,
            playedAt: submittedAt,
            durationSeconds: 2100,
            mode: "Competitive",
            won: shouldWin,
            stats: achieved as Prisma.InputJsonValue,
            raw: { seeded: true } as Prisma.InputJsonValue,
            source: "CONNECTOR_API",
            trusted: true,
          },
        })
      : null;

    await prisma.challengeEntry.update({
      where: { id: entry.id },
      data: {
        status: "SUBMITTED",
        submittedAt,
        achieved: achieved as Prisma.InputJsonValue,
        score: evaluation.score,
      },
    });

    // Verification case: pending ones stay open, settled ones are approved.
    const pending = item.outcome === "submitted";
    const autoChecks = [
      { rule: "source.trusted", label: "Trusted data source", passed: true, detail: "Match pulled directly from the publisher API.", weight: 2 },
      { rule: "account.linked", label: "Game account linked", passed: true, detail: `Verified on ${account?.handle ?? "linked account"}.`, weight: 4 },
      { rule: "timing.window", label: "Played inside the challenge window", passed: true, detail: "Match falls within the challenge window.", weight: 4 },
      { rule: "stats.consistent", label: "Claimed stats match observed", passed: true, detail: "Submitted stats agree with the verified match data.", weight: 3 },
      {
        rule: "stats.plausible",
        label: "Performance within plausible range",
        passed: !pending,
        detail: pending
          ? "Stats sit 4.2 standard deviations from this player's benchmark."
          : "Performance is consistent with this player's history.",
        weight: 2,
      },
      { rule: "risk.clear", label: "No blocking risk signals", passed: true, detail: "Risk score 12/100.", weight: 2 },
      { rule: "match.unique", label: "Match not already submitted", passed: true, detail: "Match has not been used for another entry.", weight: 4 },
    ];

    await prisma.verificationCase.create({
      data: {
        entryId: entry.id,
        userId,
        matchResultId: match?.id ?? null,
        status: pending ? "MANUAL_REVIEW" : "APPROVED",
        source: "CONNECTOR_API",
        autoChecks: autoChecks as unknown as Prisma.InputJsonValue,
        autoScore: pending ? 0.81 : 1,
        claimedStats: achieved as Prisma.InputJsonValue,
        observedStats: achieved as Prisma.InputJsonValue,
        discrepancies: [],
        reviewNote: pending ? null : "Automated verification passed",
        reviewedAt: pending ? null : submittedAt,
        slaDueAt: pending ? new Date(submittedAt.getTime() + 24 * 3_600_000) : null,
        createdAt: submittedAt,
      },
    });

    if (pending) {
      await prisma.challenge.update({
        where: { id: challengeId },
        data: { status: "AWAITING_VERIFICATION" },
      });
      continue;
    }

    // Settle: capture the hold, then pay the prize if they won.
    if (challenge.entryFeeCents > 0n) {
      const fee = (challenge.entryFeeCents * BigInt(challenge.rakeBps)) / 10_000n;
      const toPool = challenge.entryFeeCents - fee;
      const lines = [
        { accountId: accounts.reserved, amountCents: -challenge.entryFeeCents, memo: "Entry captured" },
      ];
      if (toPool > 0n) lines.push({ accountId: prizePool.id, amountCents: toPool, memo: "Prize pool" });
      if (fee > 0n) lines.push({ accountId: feeAccount.id, amountCents: fee, memo: "Platform fee" });

      await postTransaction(
        {
          type: "ENTRY_CAPTURE",
          description: "Entry fee captured at settlement",
          idempotencyKey: `entry-capture:${entry.id}`,
          entryId: entry.id,
          metadata: { rakeBps: challenge.rakeBps, feeCents: Number(fee) },
          lines,
        },
        prisma,
      );
    }

    const payout = shouldWin ? challenge.prizeCents : 0n;
    if (payout > 0n) {
      await postTransaction(
        {
          type: "PRIZE_PAYOUT",
          description: `Prize — ${challenge.title}`,
          idempotencyKey: `prize:${entry.id}`,
          entryId: entry.id,
          allowNegative: [prizePool.id],
          lines: [
            { accountId: prizePool.id, amountCents: -payout, memo: "Prize awarded" },
            { accountId: accounts.available, amountCents: payout, memo: "Prize won" },
          ],
        },
        prisma,
      );
      await prisma.wallet.update({
        where: { id: accounts.walletId },
        data: { lifetimeWinningsCents: { increment: payout } },
      });
    }

    await prisma.challengeEntry.update({
      where: { id: entry.id },
      data: {
        status: shouldWin ? "WON" : "LOST",
        payoutCents: payout,
        placement: shouldWin ? 1 : null,
        settledAt: new Date(submittedAt.getTime() + 5 * 60_000),
      },
    });

    // Single-entrant challenges close once they're graded.
    if (challenge.maxEntrants === 1) {
      await prisma.challenge.update({
        where: { id: challengeId },
        data: { status: "SETTLED", settledAt: new Date(submittedAt.getTime() + 5 * 60_000) },
      });
    }
  }
}

/** Deterministic PRNG so the demo world is identical on every reseed. */
function seededRandom(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Back-fills a few months of settled challenges.
 *
 * The point of this block is the calibration page: outcomes are *sampled from
 * the probability the model quoted*, not hand-picked. That means the seeded
 * world behaves like a correctly-calibrated book — realised hit rate tracks the
 * quoted rate within sampling noise — so the operator tooling can be seen
 * working against honest data rather than a rigged fixture.
 */
async function seedHistoricalEntries(
  userIds: Map<string, string>,
  gameIds: Map<string, string>,
) {
  const adminId = userIds.get("admin@podium.gg")!;
  const gateway = await getSystemAccount("SYSTEM_PAYMENT_GATEWAY", prisma);
  const prizePool = await getSystemAccount("SYSTEM_PRIZE_POOL", prisma);
  const feeAccount = await getSystemAccount("SYSTEM_PLATFORM_FEE", prisma);

  const players = USERS.filter((u) => u.games.length > 0 && !u.role);
  const rand = seededRandom("podium-history-v1");

  // Price points spread across the band the product actually sells at.
  const PRICE_POINTS: { entry: number; prize: number }[] = [
    { entry: 200, prize: 700 },
    { entry: 300, prize: 1000 },
    { entry: 500, prize: 1800 },
    { entry: 500, prize: 2000 },
    { entry: 1000, prize: 3500 },
    { entry: 1000, prize: 4000 },
    { entry: 1500, prize: 5000 },
  ];

  const STAT_BY_GAME: Record<string, string[]> = {
    valorant: ["kills", "kd", "damage", "headshotPct"],
    cs2: ["kills", "kd", "headshotPct", "damage"],
    warzone: ["kills", "damage", "survivalSeconds"],
    fortnite: ["kills", "damage", "survivalSeconds"],
    "league-of-legends": ["kills", "assists", "damage", "objectives"],
    "apex-legends": ["kills", "damage", "assists"],
  };

  let created = 0;
  let won = 0;

  for (let week = 20; week >= 1; week -= 1) {
    for (const player of players) {
      // Not every player plays every week.
      if (rand() > 0.72) continue;

      const gameSlug = player.games[Math.floor(rand() * player.games.length)];
      const gameId = gameIds.get(gameSlug)!;
      const userId = userIds.get(player.email)!;

      const rating = await prisma.skillRating.findUnique({
        where: { userId_gameId: { userId, gameId } },
      });
      if (!rating) continue;

      const price = PRICE_POINTS[Math.floor(rand() * PRICE_POINTS.length)];
      const stats = STAT_BY_GAME[gameSlug] ?? ["kills"];
      const stat = stats[Math.floor(rand() * stats.length)];

      const targetWinProbability = Number(
        probabilityForMargin(price.entry, price.prize, DEFAULT_HOUSE_CONFIG.targetMarginBps).toFixed(4),
      );

      const settledAt = new Date(Date.now() - week * 7 * 86_400_000 - Math.floor(rand() * 6) * 86_400_000);

      const challenge = await prisma.challenge.create({
        data: {
          slug: `archive-${gameSlug}-${stat}-w${week}-${created}`,
          gameId,
          creatorId: adminId,
          title: `${STAT_TITLES[stat] ?? "Personal Best"} — week ${13 - week}`,
          description: `Archived weekly challenge on ${stat}. Target solved per entrant from their own verified history.`,
          format: "BENCHMARK",
          status: "SETTLED",
          entryFeeCents: BigInt(price.entry),
          prizeCents: BigInt(price.prize),
          rakeBps: 1000,
          difficulty: 3,
          maxEntrants: 1,
          entrantCount: 1,
          targetWinProbability,
          houseMarginBps: DEFAULT_HOUSE_CONFIG.targetMarginBps,
          objectives: [{ stat, op: "gte", weight: 1 }] as Prisma.InputJsonValue,
          opensAt: new Date(settledAt.getTime() - 3 * 86_400_000),
          expiresAt: new Date(settledAt.getTime() - 3_600_000),
          settledAt,
        },
      });

      const priors = await getPriors(gameId);
      const targets = resolveObjectives(
        parseObjectives(challenge.objectives),
        normaliseBenchmarks(rating.benchmarkStats),
        rating.confidence,
        { desiredJointProbability: targetWinProbability, priors, config: DEFAULT_HOUSE_CONFIG },
      );
      if (targets.some((t) => t.target === null)) {
        await prisma.challenge.delete({ where: { id: challenge.id } });
        continue;
      }

      const modelledWinProbability = jointWinProbability(
        targets,
        DEFAULT_HOUSE_CONFIG.statCorrelation,
      )!;
      const economics = economicsFor({
        entryFeeCents: price.entry,
        prizeCents: price.prize,
        winProbability: modelledWinProbability,
      });

      // The outcome is drawn from the quoted probability. This is what makes
      // the calibration report meaningful instead of decorative.
      //
      // Deliberately its own PRNG stream, keyed per entry: sharing the main
      // stream couples the outcome to how many draws the surrounding code
      // happened to consume, which shows up as spurious autocorrelation in the
      // realised hit rate. An independent stream makes the seeded book provably
      // fair rather than approximately so.
      const didWin = seededRandom(`outcome:${player.email}:${gameSlug}:${stat}:w${week}`)() <
        modelledWinProbability;

      const accounts = await getWalletAccounts(userId, prisma);

      // Fund the entry so historical play doesn't overdraw present-day balances.
      await postTransaction(
        {
          type: "DEPOSIT",
          description: "Deposit via card",
          idempotencyKey: `deposit:hist_${challenge.id}`,
          externalRef: `pi_hist_${challenge.id.slice(-10)}`,
          lines: [
            { accountId: gateway.id, amountCents: -BigInt(price.entry), memo: "Funds received" },
            { accountId: accounts.available, amountCents: BigInt(price.entry), memo: "Deposit" },
          ],
        },
        prisma,
      );
      await prisma.wallet.update({
        where: { id: accounts.walletId },
        data: { lifetimeDepositsCents: { increment: BigInt(price.entry) } },
      });

      const achieved: NormalisedStats = {};
      for (const target of targets) {
        if (target.target === null) continue;
        const factor = didWin ? 1 + rand() * 0.25 : 0.6 + rand() * 0.35;
        achieved[target.stat] = Number((target.target * factor).toFixed(3));
      }

      const entry = await prisma.challengeEntry.create({
        data: {
          challengeId: challenge.id,
          userId,
          status: didWin ? "WON" : "LOST",
          entryFeeCents: BigInt(price.entry),
          payoutCents: didWin ? BigInt(price.prize) : 0n,
          skillRatingAtEntry: rating.rating,
          modelledWinProbability,
          expectedMarginBps: economics.marginBps,
          targets: targets as unknown as Prisma.InputJsonValue,
          achieved: achieved as Prisma.InputJsonValue,
          score: didWin ? 1 : Number((0.5 + rand() * 0.3).toFixed(3)),
          placement: didWin ? 1 : null,
          joinedAt: new Date(settledAt.getTime() - 2 * 86_400_000),
          submittedAt: new Date(settledAt.getTime() - 3_600_000),
          settledAt,
        },
      });

      // Hold -> capture -> (prize). Same postings the live path makes.
      await postTransaction(
        {
          type: "ENTRY_HOLD",
          description: `Entry — ${challenge.title}`,
          idempotencyKey: `entry-hold:${entry.id}`,
          entryId: entry.id,
          lines: [
            { accountId: accounts.available, amountCents: -BigInt(price.entry), memo: "Entry hold" },
            { accountId: accounts.reserved, amountCents: BigInt(price.entry), memo: "Reserved for entry" },
          ],
        },
        prisma,
      );

      const fee = (BigInt(price.entry) * 1000n) / 10_000n;
      const toPool = BigInt(price.entry) - fee;
      await postTransaction(
        {
          type: "ENTRY_CAPTURE",
          description: "Entry fee captured at settlement",
          idempotencyKey: `entry-capture:${entry.id}`,
          entryId: entry.id,
          lines: [
            { accountId: accounts.reserved, amountCents: -BigInt(price.entry), memo: "Entry captured" },
            { accountId: prizePool.id, amountCents: toPool, memo: "Prize pool" },
            { accountId: feeAccount.id, amountCents: fee, memo: "Platform fee" },
          ],
        },
        prisma,
      );

      if (didWin) {
        await postTransaction(
          {
            type: "PRIZE_PAYOUT",
            description: `Prize — ${challenge.title}`,
            idempotencyKey: `prize:${entry.id}`,
            entryId: entry.id,
            allowNegative: [prizePool.id],
            lines: [
              { accountId: prizePool.id, amountCents: -BigInt(price.prize), memo: "Prize awarded" },
              { accountId: accounts.available, amountCents: BigInt(price.prize), memo: "Prize won" },
            ],
          },
          prisma,
        );
        await prisma.wallet.update({
          where: { id: accounts.walletId },
          data: { lifetimeWinningsCents: { increment: BigInt(price.prize) } },
        });
        won += 1;
      }

      await prisma.verificationCase.create({
        data: {
          entryId: entry.id,
          userId,
          status: "APPROVED",
          source: "CONNECTOR_API",
          autoChecks: [] as unknown as Prisma.InputJsonValue,
          autoScore: 1,
          claimedStats: achieved as Prisma.InputJsonValue,
          observedStats: achieved as Prisma.InputJsonValue,
          discrepancies: [],
          reviewNote: "Automated verification passed",
          reviewedAt: settledAt,
          createdAt: new Date(settledAt.getTime() - 3_600_000),
        },
      });

      created += 1;
    }
  }

  console.info(
    `   ${created} historical entries, ${won} won (${Math.round((won / Math.max(created, 1)) * 100)}%)`,
  );
}

const STAT_TITLES: Record<string, string> = {
  kills: "Frag Count",
  kd: "Ratio Push",
  damage: "Damage Ceiling",
  headshotPct: "Precision Run",
  survivalSeconds: "Stay Alive",
  assists: "Playmaker",
  objectives: "Objective Control",
};

async function seedWithdrawals(userIds: Map<string, string>) {
  const specs = [
    { email: "kite@example.com", amount: 5_000, status: "REQUESTED" as const, risk: "LOW" as const },
    { email: "nova@example.com", amount: 2_500, status: "COMPLIANCE_HOLD" as const, risk: "MEDIUM" as const },
    { email: "ember@example.com", amount: 1_500, status: "PAID" as const, risk: "LOW" as const },
  ];

  for (const spec of specs) {
    const userId = userIds.get(spec.email)!;
    const accounts = await getWalletAccounts(userId, prisma);
    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { id: accounts.walletId } });
    if (wallet.availableCents < BigInt(spec.amount)) continue;

    const checks = [
      { code: "account.status", label: "Account standing", passed: true, detail: "Account is in good standing.", severity: "blocking" },
      { code: "jurisdiction.allowed", label: "Jurisdiction", passed: true, detail: "Open market.", severity: "blocking" },
      { code: "age.minimum", label: "Age requirement", passed: true, detail: "Age verified.", severity: "blocking" },
      { code: "terms.accepted", label: "Terms accepted", passed: true, detail: "Current terms accepted.", severity: "blocking" },
      { code: "account.age", label: "Account age", passed: true, detail: "Account age requirement met.", severity: "blocking" },
      { code: "email.verified", label: "Email verified", passed: true, detail: "Email confirmed.", severity: "blocking" },
      {
        code: "kyc.threshold",
        label: "Identity verification",
        passed: spec.status !== "COMPLIANCE_HOLD",
        detail:
          spec.status === "COMPLIANCE_HOLD"
            ? "Identity verification is required before this withdrawal can be released."
            : "Identity verified.",
        severity: "blocking",
      },
      { code: "wallet.not_frozen", label: "Wallet status", passed: true, detail: "Wallet is active.", severity: "blocking" },
      { code: "fraud.open_flags", label: "Risk review", passed: true, detail: "No open risk cases.", severity: "blocking" },
    ];

    const withdrawal = await prisma.withdrawalRequest.create({
      data: {
        userId,
        amountCents: BigInt(spec.amount),
        feeCents: 0n,
        netCents: BigInt(spec.amount),
        status: spec.status,
        method: "bank_transfer",
        destination: { token: "tok_seed_demo", label: "Bank transfer", last4: "4242" },
        complianceChecks: checks as unknown as Prisma.InputJsonValue,
        riskLevel: spec.risk,
        requestedAt: new Date(Date.now() - 12 * 3_600_000),
        ...(spec.status === "PAID" ? { paidAt: new Date(Date.now() - 6 * 3_600_000) } : {}),
      },
    });

    await postTransaction(
      {
        type: "WITHDRAWAL",
        description: "Withdrawal requested",
        idempotencyKey: `withdrawal-reserve:${withdrawal.id}`,
        withdrawalId: withdrawal.id,
        lines: [
          { accountId: accounts.available, amountCents: -BigInt(spec.amount), memo: "Withdrawal hold" },
          { accountId: accounts.pending, amountCents: BigInt(spec.amount), memo: "Pending payout" },
        ],
      },
      prisma,
    );

    if (spec.status === "PAID") {
      const clearing = await getSystemAccount("SYSTEM_PAYOUT_CLEARING", prisma);
      await postTransaction(
        {
          type: "WITHDRAWAL",
          description: "Withdrawal paid",
          idempotencyKey: `withdrawal-settle:${withdrawal.id}`,
          withdrawalId: withdrawal.id,
          externalRef: `po_seed_${withdrawal.id.slice(-8)}`,
          lines: [
            { accountId: accounts.pending, amountCents: -BigInt(spec.amount), memo: "Payout sent" },
            { accountId: clearing.id, amountCents: BigInt(spec.amount), memo: "Funds released" },
          ],
        },
        prisma,
      );
      await prisma.wallet.update({
        where: { id: accounts.walletId },
        data: { lifetimeWithdrawalsCents: BigInt(spec.amount) },
      });
      await prisma.auditLog.create({
        data: {
          action: "withdrawal.approve",
          entityType: "WithdrawalRequest",
          entityId: withdrawal.id,
          summary: `Approved withdrawal of ${spec.amount} cents`,
          reason: "All compliance checks passed",
        },
      });
    }
  }
}

async function seedFraud(userIds: Map<string, string>) {
  const vexId = userIds.get("vex@example.com")!;

  // Run the real risk engine so the flag matches what production would produce.
  const assessment = assessRisk({
    sharedDeviceAccounts: 3,
    distinctIps24h: 9,
    depositToWithdrawalHours: 1.4,
    accountAgeHours: 96,
    ratingVelocity: 240,
  });

  await prisma.riskProfile.create({
    data: {
      userId: vexId,
      score: assessment.score,
      level: assessment.level,
      signals: {
        sharedDeviceAccounts: 3,
        distinctIps24h: 9,
        depositToWithdrawalHours: 1.4,
        accountAgeHours: 96,
        ratingVelocity: 240,
      } as Prisma.InputJsonValue,
    },
  });

  const primary = assessment.findings[0];
  if (primary) {
    await prisma.fraudFlag.create({
      data: {
        userId: vexId,
        type: primary.type,
        status: "OPEN",
        severity: primary.severity,
        score: primary.score,
        title: primary.title,
        detail: primary.detail,
        evidence: primary.evidence as Prisma.InputJsonValue,
      },
    });
  }

  // A lower-risk profile on a clean account, so the contrast is visible.
  for (const email of ["quill@example.com", "halo@example.com"]) {
    const clean = assessRisk({ sharedDeviceAccounts: 1, distinctIps24h: 2, accountAgeHours: 900 });
    await prisma.riskProfile.create({
      data: {
        userId: userIds.get(email)!,
        score: clean.score,
        level: clean.level,
        signals: { sharedDeviceAccounts: 1, distinctIps24h: 2 } as Prisma.InputJsonValue,
      },
    });
  }

  await prisma.wallet.updateMany({
    where: { userId: vexId },
    data: { frozen: true, frozenReason: "Account under review" },
  });
}

async function seedSupportAndPromos(userIds: Map<string, string>) {
  const supportId = userIds.get("support@podium.gg")!;

  const tickets = [
    { email: "nova@example.com", subject: "Withdrawal held for 2 days", category: "payments", priority: "HIGH" as const, status: "WAITING_ON_SUPPORT" as const, body: "My $25 withdrawal has been on compliance hold since Tuesday. The app says identity verification is needed but I already submitted documents." },
    { email: "drift@example.com", subject: "Result not counted on Resurgence Rampage", category: "verification", priority: "HIGH" as const, status: "OPEN" as const, body: "I hit 11 kills against a target of 8 but the entry still says under review. Match ID is in my history." },
    { email: "quill@example.com", subject: "Can't link my Steam account", category: "technical", priority: "NORMAL" as const, status: "OPEN" as const, body: "Getting an error when I try to link CS2. It says the account is already claimed but I've never used Podium before." },
    { email: "rook@example.com", subject: "How is my benchmark calculated?", category: "general", priority: "LOW" as const, status: "RESOLVED" as const, body: "Just curious how you work out my target — is it my last 10 games or all of them?" },
  ];

  for (const spec of tickets) {
    const userId = userIds.get(spec.email)!;
    const createdAt = new Date(Date.now() - (12 + tickets.indexOf(spec) * 8) * 3_600_000);
    await prisma.supportTicket.create({
      data: {
        userId,
        subject: spec.subject,
        category: spec.category,
        priority: spec.priority,
        status: spec.status,
        createdAt,
        ...(spec.status === "RESOLVED"
          ? {
              assigneeId: supportId,
              firstResponseAt: new Date(createdAt.getTime() + 2 * 3_600_000),
              resolvedAt: new Date(createdAt.getTime() + 4 * 3_600_000),
            }
          : {}),
        messages: {
          create: [
            { authorId: userId, body: spec.body, createdAt },
            ...(spec.status === "RESOLVED"
              ? [
                  {
                    authorId: supportId,
                    body: "It's a rolling exponential average weighted toward your recent matches, damped by how confident we are in your rating. The breakdown on each rating change shows the exact numbers used.",
                    createdAt: new Date(createdAt.getTime() + 2 * 3_600_000),
                  },
                ]
              : []),
          ],
        },
      },
    });
  }

  const promos = [
    { code: "FIRSTDROP", name: "First challenge on us", type: "FREE_ENTRY" as const, description: "New players get their first paid challenge entry refunded if they don't hit the target.", valueCents: 500n, status: "ACTIVE" },
    { code: "DOUBLEUP", name: "100% deposit match", type: "DEPOSIT_MATCH" as const, description: "Match your first deposit up to $25 in challenge credit.", valueCents: 2500n, valueBps: 10_000, status: "ACTIVE" },
    { code: "NORAKE", name: "Rake-free weekend", type: "RAKE_FREE" as const, description: "Zero platform fee on every entry, Friday through Sunday.", valueBps: 1000, status: "PAUSED" },
  ];

  for (const promo of promos) {
    await prisma.promoCampaign.create({
      data: {
        code: promo.code,
        name: promo.name,
        type: promo.type,
        description: promo.description,
        status: promo.status,
        valueCents: promo.valueCents ?? 0n,
        valueBps: promo.valueBps ?? 0,
        maxRedemptions: 1000,
        redemptions: promo.status === "ACTIVE" ? 137 : 0,
        perUserLimit: 1,
        endsAt: new Date(Date.now() + 30 * 86_400_000),
      },
    });
  }
}

async function seedNotifications(userIds: Map<string, string>) {
  const specs: {
    email: string;
    type: Prisma.NotificationCreateInput["type"];
    title: string;
    body: string;
    href?: string;
    read?: boolean;
    hoursAgo: number;
  }[] = [
    { email: "nova@example.com", type: "PRIZE_CREDITED", title: "You won — prize credited", body: 'Your prize from "Premier Precision" is in your wallet.', href: "/app/wallet", hoursAgo: 3 },
    { email: "nova@example.com", type: "VERIFICATION_NEEDED", title: "Result under review", body: 'Your result for "Clean Sheet" is being verified. Most reviews finish within 24 hours.', href: "/app/challenges", hoursAgo: 5 },
    { email: "nova@example.com", type: "KYC_REQUIRED", title: "Withdrawal needs a review", body: "Identity verification is required before this withdrawal can be released.", href: "/app/withdraw", hoursAgo: 11 },
    { email: "kite@example.com", type: "PRIZE_CREDITED", title: "You won — prize credited", body: 'Your prize from "Twenty Up" is in your wallet.', href: "/app/wallet", read: true, hoursAgo: 26 },
    { email: "kite@example.com", type: "MATCH_COMPLETED", title: "Challenge settled", body: '"Squad Wipe" is complete. You didn\'t hit the target this time.', href: "/app/challenges", hoursAgo: 14 },
    { email: "drift@example.com", type: "MATCH_STARTED", title: "Your challenge is live", body: '"Resurgence Rampage" has started. Play your match before the window closes.', href: "/app/challenges", hoursAgo: 2 },
    { email: "drift@example.com", type: "PRIZE_CREDITED", title: "You won — prize credited", body: 'Your prize from "First Blood Bonus" is in your wallet.', href: "/app/wallet", read: true, hoursAgo: 40 },
    { email: "ember@example.com", type: "WITHDRAWAL_APPROVED", title: "Withdrawal approved", body: "Your withdrawal of $15.00 is on its way.", href: "/app/wallet", hoursAgo: 7 },
    { email: "vex@example.com", type: "ACCOUNT_RESTRICTED", title: "Your account is under review", body: "We've paused play and withdrawals while our team reviews recent activity.", href: "/support", hoursAgo: 20 },
    { email: "rook@example.com", type: "PROMO_ANNOUNCEMENT", title: "Rake-free weekend incoming", body: "Zero platform fee on every entry from Friday. Set a reminder.", href: "/app/challenges", hoursAgo: 30 },
    { email: "creator@example.com", type: "PARTNER_APPROVED", title: "You're a Podium partner", body: "Your partner dashboard and referral link are live. Share your link to start earning.", href: "/app/profile", read: true, hoursAgo: 72 },
    { email: "halo@example.com", type: "SYSTEM", title: "Welcome to Podium", body: "Link a game account to get your Skill Rating, then pick your first challenge.", href: "/app/link-games", hoursAgo: 96 },
  ];

  for (const spec of specs) {
    const userId = userIds.get(spec.email);
    if (!userId) continue;
    const createdAt = new Date(Date.now() - spec.hoursAgo * 3_600_000);
    await prisma.notification.create({
      data: {
        userId,
        type: spec.type,
        channel: "IN_APP",
        title: spec.title,
        body: spec.body,
        href: spec.href ?? null,
        readAt: spec.read ? new Date(createdAt.getTime() + 3_600_000) : null,
        deliveredAt: createdAt,
        createdAt,
      },
    });
  }
}

async function summarise() {
  const [users, games, challenges, entries, transactions, verifications, partners, withdrawals, flags, notifications] =
    await Promise.all([
      prisma.user.count(),
      prisma.game.count(),
      prisma.challenge.count(),
      prisma.challengeEntry.count(),
      prisma.ledgerTransaction.count(),
      prisma.verificationCase.count(),
      prisma.partner.count(),
      prisma.withdrawalRequest.count(),
      prisma.fraudFlag.count(),
      prisma.notification.count(),
    ]);

  const priced = await prisma.challengeEntry.count({
    where: { modelledWinProbability: { not: null } },
  });
  const settledPriced = await prisma.challengeEntry.findMany({
    where: { status: { in: ["WON", "LOST"] }, modelledWinProbability: { not: null } },
    select: { status: true, modelledWinProbability: true },
  });
  const meanQuoted =
    settledPriced.length > 0
      ? settledPriced.reduce((a, e) => a + (e.modelledWinProbability ?? 0), 0) / settledPriced.length
      : 0;
  const realised =
    settledPriced.length > 0
      ? settledPriced.filter((e) => e.status === "WON").length / settledPriced.length
      : 0;

  // Prove the ledger balances before declaring success.
  const imbalanced = await prisma.$queryRaw<{ id: string }[]>`
    SELECT t.id FROM ledger_transactions t
    JOIN ledger_entries e ON e."transactionId" = t.id
    GROUP BY t.id HAVING SUM(e."amountCents") <> 0
  `;

  console.info(`
✔ Seed complete

  Users            ${users}
  Games            ${games}
  Challenges       ${challenges}
  Entries          ${entries}
  Ledger txs       ${transactions}
  Verifications    ${verifications}
  Partners         ${partners}
  Withdrawals      ${withdrawals}
  Fraud flags      ${flags}
  Notifications    ${notifications}

  Ledger integrity ${imbalanced.length === 0 ? "✔ every transaction balances" : `✘ ${imbalanced.length} IMBALANCED`}
  House model      ${priced} entries priced · quoted ${(meanQuoted * 100).toFixed(0)}% vs realised ${(realised * 100).toFixed(0)}% on ${settledPriced.length} settled

  Sign in with any seeded email and the password:  ${DEMO_PASSWORD}

    admin@podium.gg      SUPER_ADMIN  → /admin
    support@podium.gg    SUPPORT      → /admin (limited)
    nova@example.com     PLAYER       → /app/dashboard
    creator@example.com  PARTNER      → /app/dashboard
`);

  if (imbalanced.length > 0) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await closeRedis();
  });
