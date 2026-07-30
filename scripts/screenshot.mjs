import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";

/**
 * Captures every page of the running app for review.
 *
 * Three passes: public (no session), player (signed in as a seeded player) and
 * admin (signed in as the super admin). Desktop full-page plus a mobile pass
 * over the surfaces that matter most on a phone.
 *
 *   node scripts/screenshot.mjs [baseUrl] [outDir]
 */

const BASE = process.argv[2] ?? "http://localhost:3100";
const OUT = process.argv[3] ?? "screenshots";
const PASSWORD = "PodiumDemo2026!";

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

const PUBLIC_PAGES = [
  ["home", "/", "Home"],
  ["how-it-works", "/how-it-works", "How it works"],
  ["games", "/games", "Supported games"],
  ["challenges-public", "/challenges", "Challenge marketplace"],
  ["leaderboard", "/leaderboard", "Leaderboard"],
  ["wallet-fees", "/wallet", "Wallet & fees"],
  ["partners", "/partners", "Partner program"],
  ["faq", "/faq", "FAQ"],
  ["support", "/support", "Support"],
  ["legal-terms", "/legal/terms", "Terms of service"],
  ["legal-privacy", "/legal/privacy", "Privacy policy"],
  ["legal-responsible-play", "/legal/responsible-play", "Responsible play"],
  ["legal-compliance", "/legal/compliance", "Compliance"],
  ["login", "/login", "Log in"],
  ["signup", "/signup", "Sign up — step 1"],
];

const PLAYER_PAGES = [
  ["app-dashboard", "/app/dashboard", "Player dashboard"],
  ["app-challenges", "/app/challenges", "Browse challenges"],
  ["app-challenges-entries", "/app/challenges?tab=active", "My entries"],
  ["app-challenges-history", "/app/challenges?tab=history", "Entry history"],
  ["app-link-games", "/app/link-games", "Linked games"],
  ["app-wallet", "/app/wallet", "Wallet"],
  ["app-withdraw", "/app/withdraw", "Withdraw"],
  ["app-notifications", "/app/notifications", "Notifications"],
  ["app-profile", "/app/profile", "Profile & limits"],
];

const ADMIN_PAGES = [
  ["admin-overview", "/admin", "Admin overview"],
  ["admin-model", "/admin/model", "House model"],
  ["admin-analytics", "/admin/analytics", "Analytics"],
  ["admin-users", "/admin/users", "Users"],
  ["admin-kyc", "/admin/kyc", "KYC review"],
  ["admin-wallets", "/admin/wallets", "Wallets & ledger"],
  ["admin-payouts", "/admin/payouts", "Payout approvals"],
  ["admin-verifications", "/admin/verifications", "Match verification"],
  ["admin-fraud", "/admin/fraud", "Risk & fraud"],
  ["admin-challenges", "/admin/challenges", "Challenge management"],
  ["admin-partners", "/admin/partners", "Partners"],
  ["admin-promos", "/admin/promos", "Promotions"],
  ["admin-cms", "/admin/cms", "CMS"],
  ["admin-support", "/admin/support", "Support queue"],
  ["admin-audit", "/admin/audit", "Audit log"],
  ["admin-settings", "/admin/settings", "Settings"],
];

const MOBILE_PAGES = [
  ["m-home", "/", "Home"],
  ["m-app-dashboard", "/app/dashboard", "Dashboard"],
  ["m-app-challenges", "/app/challenges", "Challenges"],
  ["m-app-wallet", "/app/wallet", "Wallet"],
  ["m-app-profile", "/app/profile", "Profile"],
];

const manifest = [];

async function login(context, email) {
  const res = await context.request.post(`${BASE}/api/auth/login`, {
    data: { email, password: PASSWORD },
  });
  if (!res.ok()) throw new Error(`login failed for ${email}: ${res.status()}`);
}

async function shoot(page, slug, path, title, group, viewport) {
  const url = `${BASE}${path}`;
  await page.goto(url, { waitUntil: "networkidle", timeout: 45_000 });
  // Let the fade-up entrance animations settle before capturing.
  await page.waitForTimeout(450);

  const file = `${OUT}/${slug}.png`;
  await page.screenshot({ path: file, fullPage: true });
  manifest.push({ slug, path, title, group, file: `${slug}.png`, viewport });
  console.info(`  ✔ ${slug.padEnd(28)} ${path}`);
}

async function main() {
  await mkdir(OUT, { recursive: true });
  // The environment pre-installs Chromium under a versioned path; prefer it so
  // nothing tries to download a browser at run time.
  const bundled = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
  const browser = await chromium.launch({
    ...(existsSync(bundled) ? { executablePath: bundled } : {}),
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });

  // ------------------------------------------------------------ public ----
  console.info("Public pages");
  const publicCtx = await browser.newContext({ viewport: DESKTOP, deviceScaleFactor: 1 });
  const publicPage = await publicCtx.newPage();
  for (const [slug, path, title] of PUBLIC_PAGES) {
    await shoot(publicPage, slug, path, title, "Public site", "desktop");
  }

  // Sign-up step 2 shows the live age/jurisdiction gate, which is worth seeing.
  // Reload from a different route so the form remounts cleanly, and wait for
  // hydration before driving it.
  await publicPage.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await publicPage.goto(`${BASE}/signup`, { waitUntil: "domcontentloaded" });
  await publicPage.waitForSelector("#email", { state: "visible", timeout: 20_000 });
  await publicPage.waitForTimeout(600);
  await publicPage.fill("#email", "newplayer@example.com");
  await publicPage.fill("#displayName", "NewPlayer");
  await publicPage.fill("#password", "PodiumDemo2026!");
  await publicPage.click('button[type="submit"]');
  await publicPage.waitForSelector("#countryCode", { state: "visible", timeout: 20_000 });
  await publicPage.selectOption("#countryCode", "US");
  await publicPage.waitForSelector("#regionCode", { state: "visible", timeout: 20_000 });
  await publicPage.selectOption("#regionCode", "WA");
  await publicPage.fill("#dateOfBirth", "1998-04-12");
  await publicPage.waitForTimeout(600);
  await publicPage.screenshot({ path: `${OUT}/signup-eligibility.png`, fullPage: true });
  manifest.push({
    slug: "signup-eligibility",
    path: "/signup",
    title: "Sign up — age & jurisdiction gate",
    group: "Public site",
    file: "signup-eligibility.png",
    viewport: "desktop",
  });
  console.info("  ✔ signup-eligibility            /signup (step 2)");
  await publicCtx.close();

  // ------------------------------------------------------------ player ----
  console.info("Player app");
  const playerCtx = await browser.newContext({ viewport: DESKTOP });
  await login(playerCtx, "nova@example.com");
  const playerPage = await playerCtx.newPage();
  for (const [slug, path, title] of PLAYER_PAGES) {
    await shoot(playerPage, slug, path, title, "Player app", "desktop");
  }

  // Challenge detail with the odds panel — the signature screen. Pick one on a
  // title this player has actually linked, so the model has history to price.
  const list = await playerCtx.request.get(`${BASE}/api/challenges?limit=50`);
  const { data } = await list.json();
  const linked = await playerCtx.request.get(`${BASE}/api/profile`);
  const profile = await linked.json();
  const gameIds = new Set(profile.data.skills.map((s) => s.gameId));
  const mine = data.items.filter((c) => gameIds.has(c.game.id));

  // Benchmark is the signature format — objectives are the win condition, so
  // the quoted probability is literally the player's chance of winning.
  const benchmark = mine.find((c) => c.format === "BENCHMARK" && c.entryFeeCents > 0 && !c.myEntry);
  if (benchmark) {
    await shoot(
      playerPage,
      "app-challenge-detail",
      `/app/challenge/${benchmark.id}`,
      "Challenge detail — benchmark: your target, your real odds",
      "Player app",
      "desktop",
    );
  }

  // A tournament frames the same number differently: placement pays, so
  // clearing every target is a floor rather than the win condition.
  const tournament = mine.find((c) => c.format === "TOURNAMENT" && !c.myEntry);
  if (tournament) {
    await shoot(
      playerPage,
      "app-challenge-tournament",
      `/app/challenge/${tournament.id}`,
      "Challenge detail — tournament",
      "Player app",
      "desktop",
    );
  }

  // An entered challenge shows frozen targets and progress instead.
  const entered = data.items.find((c) => c.myEntry);
  if (entered) {
    await shoot(
      playerPage,
      "app-challenge-entered",
      `/app/challenge/${entered.id}`,
      "Challenge detail — entered",
      "Player app",
      "desktop",
    );
  }
  await playerCtx.close();

  // ------------------------------------------------------------- admin ----
  console.info("Admin console");
  const adminCtx = await browser.newContext({ viewport: DESKTOP });
  await login(adminCtx, "admin@podium.gg");
  const adminPage = await adminCtx.newPage();
  for (const [slug, path, title] of ADMIN_PAGES) {
    await shoot(adminPage, slug, path, title, "Admin console", "desktop");
  }
  await adminCtx.close();

  // ------------------------------------------------------------ mobile ----
  console.info("Mobile");
  const mobileCtx = await browser.newContext({
    viewport: MOBILE,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  await login(mobileCtx, "nova@example.com");
  const mobilePage = await mobileCtx.newPage();
  for (const [slug, path, title] of MOBILE_PAGES) {
    await shoot(mobilePage, slug, path, title, "Mobile", "mobile");
  }
  await mobileCtx.close();

  await browser.close();
  await writeFile(`${OUT}/manifest.json`, JSON.stringify(manifest, null, 2));
  console.info(`\n${manifest.length} screenshots → ${OUT}/`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
