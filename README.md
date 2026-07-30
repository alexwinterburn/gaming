# Podium

**A skill-based gaming rewards platform.** Players link a game account, the
platform imports their verified match history, and every paid challenge sets a
target calculated from *that player's own distribution* — so a Bronze player and
a Diamond player can enter the same challenge, for the same prize, with
genuinely comparable odds.

Original work. Not affiliated with, endorsed by, or derived from any existing
product, and it uses no third-party branding, assets or copy.

```
Sign up → verify age/market → link a game account → get a Skill Rating
   → pick a challenge → entry fee held → play → result verified → prize credited → withdraw
```

---

## Contents

- [Quick start](#quick-start)
- [The benchmark & house model](#the-benchmark--house-model) ← the core of the product
- [Architecture](#architecture)
- [The money path](#the-money-path)
- [Verification & anti-fraud](#verification--anti-fraud)
- [Compliance](#compliance)
- [Game connectors](#game-connectors)
- [Routes](#routes)
- [Data model](#data-model)
- [Testing](#testing)
- [Configuration](#configuration)
- [What is mocked, and why](#what-is-mocked-and-why)

---

## Quick start

Requires Node 22+, Postgres 16+ and Redis 7+. Docker Compose provides the last two.

```bash
git clone <this repo> && cd podium
cp .env.example .env

docker compose up -d          # postgres + redis
npm install
npm run db:migrate            # apply schema
npm run db:seed               # ~170 entries of realistic demo data
npm run dev                   # http://localhost:3000

npm run worker                # in a second terminal: queues + scheduled jobs
```

### Demo accounts

Password for all seeded accounts: **`PodiumDemo2026!`**

| Email | Role | Lands on |
|---|---|---|
| `nova@example.com` | Player (Valorant, CS2) | `/app/dashboard` |
| `drift@example.com` | Player (Warzone, Fortnite) | `/app/dashboard` |
| `vex@example.com` | Player — restricted, wallet frozen | shows the restricted state |
| `creator@example.com` | Partner | `/app/dashboard` |
| `support@podium.gg` | Support — read-only staff | `/admin` (limited nav) |
| `admin@podium.gg` | Super admin | `/admin` |

Worth looking at first: **`/admin/model`** — the house model console, showing
live exposure, the reliability curve, and whether the pricing model is telling
the truth.

### Running the whole stack in Docker

```bash
docker compose --profile app up --build
```

### Reviewing every screen without running it

`scripts/screenshot.mjs` drives a headless browser through every route in three
passes — public, signed-in player, admin — and captures full-page renders at
desktop and mobile. `scripts/build-gallery.mjs` turns those into a single
self-contained HTML contact sheet with no external assets.

```bash
npm run build && npx next start -p 3100     # serve the production build
npm run screenshots -- http://localhost:3100 ./screenshots
npm run gallery -- ./screenshots ./screenshots ./gallery.html
```

Open `gallery.html` in any browser: 48 plates grouped by surface, click through
for the full-height capture of each.

---

## The benchmark & house model

This is the hard part of the product and the part everything else exists to
serve. Full source: [`src/lib/skill/`](src/lib/skill/).

The question is not "who is the best player" — it is **"what should *this*
player have to do to earn a prize, such that the challenge is fair to them and
solvent for the platform?"**

### 1. Match history becomes a distribution, not an average

An average is not enough to price anything. For each stat we maintain a
[`StatDistribution`](src/lib/skill/stats.ts):

| Field | Why it exists |
|---|---|
| `mean` | Recency-weighted (EWMA) — recent form matters more than last year's. |
| `variance` | You cannot compute a probability without spread. Two players averaging 20 kills need very different targets if one ranges 18–22 and the other 2–38. |
| `ceiling` | Decayed high-water mark. Ratchets up fast on a personal best, decays very slowly. This is the anti-sandbagging anchor. |
| `samples` | Drives shrinkage and confidence. |
| `shape` | `lognormal` for count stats (bounded at zero, right-skewed), `normal` for ratios. Fitting counts as normal understates the upper tail and hands out targets that are too easy. |

### 2. Low-sample players are shrunk toward a population prior

Two matches of history is noise. [Empirical-Bayes shrinkage](src/lib/skill/stats.ts)
pulls a thin distribution toward the population mean for that title, with weight
`n / (n + 6)`. This closes both failure modes at once:

- Two lucky games → an unwinnable target
- Two bad games → a free win

Priors are recomputed per title from every established player's own mean
([`priors.ts`](src/lib/skill/priors.ts)) — pooling raw matches would let a few
very active players dominate the estimate.

### 3. Sandbagging is defeated by anchoring to demonstrated ceiling

A pure rolling mean is trivially gamed: throw five matches, collect an easy
target, then play normally. `effectiveMean()` blends the recent mean toward the
player's proven ceiling in proportion to how far below it they have fallen.

A genuinely declining player is barely affected, because their ceiling decays
toward their new level over time. Someone who just threw five games is not.
[Tested explicitly](tests/stats.test.ts).

### 4. The target is solved from a **hit rate**, not a multiplier

This is the key inversion. Rather than "beat your average by 15%" and hope, the
challenge declares the hit rate it wants and the engine solves for the number:

```
target = Quantile(1 − p)      # lognormal or normal, fitted to this player
```

Then damped toward even money when confidence is low, and clamped into a sane
band (default 12%–55%) so nothing is ever unwinnable or trivially free.

### 5. Price sets the odds — so margin is a known quantity

```
p* = entry × (1 − margin) / prize          # hit rate the price implies
expected payout   = p × prize
expected margin   = entry − expected payout
break-even        = entry / prize
```

A $5 entry paying $20 breaks even at a 25% hit rate. Targeting a 20% gross
margin means solving every entrant's target for a **20% hit rate**.

`validateChallengeEconomics()` blocks publishing a challenge that loses money in
expectation. Overriding it requires an explicit flag and is written to the audit
log with the reason.

### 6. Multi-objective challenges account for stat correlation

Kills and damage move together. Treating objectives as independent would price
multi-objective challenges far too generously:

```
p_joint = min(p)^ρ × (∏ p)^(1−ρ)          # ρ = 0.45 default
```

ρ=0 gives the independent product, ρ=1 gives the weakest link. The inverse is
used to split the hit-rate budget across objectives, and the two are
[tested as exact inverses](tests/house.test.ts).

### 7. Exposure is tracked as a book, not a bet

One benchmark challenge is a gamble; a thousand is a business.
`portfolioExposure()` reports expected payout **and** the standard deviation of
total payout, because the number an operator needs is not just the mean but how
bad a bad week can get:

- **Max liability** — if every open entry won. Hold reserves against this.
- **Expected payout** — plan margin against this.
- **P95 payout** — the 95th percentile of unlucky settlement.

### 8. The model is continuously checked against reality

Every entry freezes the probability quoted to that player
(`ChallengeEntry.modelledWinProbability`). Once settled we know what actually
happened. [`calibration.ts`](src/lib/skill/calibration.ts) produces:

- A **reliability curve** — bucket by predicted probability, compare to realised
- A **Brier score** and a **skill score** against an always-predict-base-rate baseline
- **Expected vs realised margin** in cents

A model drifting generous is a slow, silent loss, so the maintenance worker
raises `[MODEL ALERT]` when the realised hit rate runs above what was quoted by
more than sampling noise. Visible at `/admin/model`.

The seed demonstrates this working: historical outcomes are **sampled from the
probability the model quoted**, not hand-picked, so the seeded book behaves like
a correctly calibrated one (~25% quoted vs ~26% realised over ~160 entries).

### Worked example

Real output from the seeded database:

```
Challenge: $6 entry, $22 prize (3.67× payout, break-even at 27.3%)

Player: 22 verified Valorant matches
  raw mean headshot rate ....... 22.7%
  effective mean (ceiling-adj) . 24.2%
  demonstrated ceiling ......... 32.8%
  confidence ................... 0.85

→ Target ....................... 29.8% headshot rate
→ Their win probability ........ 21.9%
→ House margin ................. 12.4%

Shown to the player verbatim:
  "Target set at 30% headshot rate — 23% beyond your recent average of 24%.
   Based on your history you hit this in roughly 22% of matches. Adjusted
   toward your proven best, since your recent games sit well below it."
```

The player sees their real odds before paying — same code path as entry, so the
preview cannot flatter them.

---

## Architecture

```
src/
├── app/
│   ├── (marketing)/       public site
│   ├── (auth)/            login, signup
│   ├── app/               player app (mobile-first)
│   ├── admin/             staff console
│   └── api/               REST endpoints + webhooks
├── components/
│   ├── ui/                primitives (Button, Card, Input, Table, …)
│   ├── app/               player surfaces
│   ├── admin/             staff surfaces
│   └── marketing/
└── lib/
    ├── skill/             ◀ stats · house · engine · priors · calibration
    ├── wallet/            ◀ ledger · service · withdrawals
    ├── challenges/        objectives · lifecycle · settlement
    ├── verification/      match verification workflow
    ├── fraud/             risk scoring
    ├── compliance/        jurisdiction rules + gates
    ├── connectors/        pluggable game adapters
    ├── payments/          provider abstraction (mock / Stripe)
    ├── notifications/     multi-channel fan-out
    ├── analytics/         dashboards
    ├── queue/             BullMQ queues + worker
    └── auth/              sessions, RBAC, passwords
```

**Stack:** Next.js 15 (App Router) · TypeScript (strict) · Tailwind · PostgreSQL
· Prisma · Redis · BullMQ · Zod · Vitest.

Design rules the codebase holds to:

- **Pure cores, thin shells.** The rating engine, house model, objective
  evaluator and risk engine are pure functions with no database access, so they
  can be tested exhaustively and replayed over historical data when tuning.
- **Money is `BigInt` cents.** No floating point anywhere in the money path.
- **Services take an optional transaction client**, so any operation can compose
  into a caller's transaction.
- **Every mutating staff action is audited** with actor, before/after and a
  mandatory reason.

---

## The money path

Full source: [`src/lib/wallet/ledger.ts`](src/lib/wallet/ledger.ts).

Strict double-entry. Four invariants, enforced in code and by the database
rather than by convention:

1. Every transaction's entries **sum to exactly zero**.
2. A user account **can never go negative**. System accounts can — that is what
   makes them the counterparty.
3. Posting is **idempotent** on `idempotencyKey`, so a retried settlement
   cannot double-pay.
4. Cached balances are updated **inside the same transaction** as the entries,
   so a crash cannot desynchronise them.

Three player balances:

| Balance | Meaning |
|---|---|
| **Available** | Spendable and withdrawable now |
| **Reserved** | Entry fees held on live challenges — still the player's money |
| **Pending** | Committed to a withdrawal in flight |

Five system accounts: payment gateway, prize pool, platform fee, promotions,
payout clearing.

### Challenge money lifecycle

```
enter      available → reserved          (a hold; nothing is spent)
leave      reserved  → available         (full refund, no fee, before lock)
settle     reserved  → prize pool + platform fee     (capture, always first)
           prize pool → available        (prize, only after capture)
cancel     reserved  → available         (every outstanding entry, in full)
```

A scheduled job re-derives every balance from raw entries and raises
`[LEDGER ALERT]` on any drift. Visible at `/admin/wallets`.

---

## Verification & anti-fraud

Three tiers of trust, descending:

1. **`CONNECTOR_API`** — we pulled the match from the publisher ourselves
2. **`WEBHOOK`** — pushed to us by a partner, signature-verified, replay-protected
3. **`PLAYER_EVIDENCE`** — a screenshot or clip. **Never auto-approves.**

Seven deterministic checks run on every submission: account linked, inside the
challenge window, stats reconcile with publisher data, performance plausible
against the player's own history, match not already used, risk signals clear,
source trusted. Weight ≥ 3 is a hard failure. Anything not auto-passing lands in
`/admin/verifications` with the discrepancies pre-computed.

The [risk engine](src/lib/fraud/engine.ts) scores eleven signal types —
multi-accounting, shared payment instruments, IP churn, geo mismatch, VPN,
implausible performance, anti-cheat signals, rapid deposit-to-withdrawal,
card testing, collusion, smurfing. Findings compound with diminishing returns so
five medium signals cannot outrank one critical one by addition.

---

## Compliance

Podium runs **skill-based competitions**: outcomes are determined by measured
performance against verified match data, with no chance element in grading. That
characterisation does not exempt it from regulation, and the architecture does
not pretend otherwise.

- Age and market checks run **before an account exists** — if we cannot serve
  someone, we do not collect their data first.
- **Markets are closed by default.** Anything not explicitly opened falls back to
  a deny policy.
- **Access and paid entry are separate switches**: markets pending review keep
  free play and lose the deposit facility.
- Sub-national overrides ship for US states and Canadian provinces.
- Every rule is **overridable per market from `/admin/settings`** without a
  deploy — the seam counsel needs.
- Withdrawals run a full check set, and a failed check **routes to a human**
  rather than silently rejecting. The player is told exactly which one.
- Evidence retention is enforced by a scheduled purge, not by operational
  discipline.
- Self-exclusion is genuinely one-way: it cannot be shortened by the player or
  by support.

> The legal pages are structural templates showing what the platform does. They
> are not legal advice and need counsel review per market before commercial
> operation.

---

## Game connectors

Every title is reached through the [`GameConnector`](src/lib/connectors/types.ts)
interface. Adding a title is an adapter, not a rewrite.

| Title | Publisher | Link method |
|---|---|---|
| Valorant | Riot | OAuth |
| League of Legends | Riot | OAuth |
| Counter-Strike 2 | Valve | Steam OAuth |
| Warzone | Activision | Handle lookup |
| Fortnite | Epic | OAuth |
| Apex Legends | EA | In-game code |

`CONNECTOR_MODE=mock` (default) wires every title to a deterministic synthetic
adapter — same account always yields the same history, so demos and tests are
reproducible. `CONNECTOR_MODE=live` requires a registered live adapter and
**fails loudly** rather than silently serving synthetic data, because fake data
settling real money is the worst available failure.

Two rules enforced hard: one publisher identity per Podium account globally, and
one game account per user per title.

---

## Routes

**Public** — `/` · `/how-it-works` · `/games` · `/challenges` · `/leaderboard` ·
`/wallet` · `/partners` · `/faq` · `/support` · `/legal/{terms,privacy,responsible-play,compliance}`

**Auth** — `/login` · `/signup`

**Player** — `/app/dashboard` · `/app/link-games` · `/app/challenges` ·
`/app/challenge/[id]` · `/app/wallet` · `/app/withdraw` · `/app/notifications` ·
`/app/profile`

**Admin** — `/admin` · `/admin/model` · `/admin/users` · `/admin/kyc` ·
`/admin/wallets` · `/admin/challenges` · `/admin/verifications` · `/admin/fraud` ·
`/admin/payouts` · `/admin/partners` · `/admin/promos` · `/admin/cms` ·
`/admin/analytics` · `/admin/audit` · `/admin/settings` · `/admin/support`

**API** — auth, profile, game linking, challenge browse/enter/leave/submit,
**`/api/challenges/[id]/preview`** (your targets and honest odds), wallet
deposit/history/withdraw, notifications, support, partners, admin moderation,
signed webhooks at `/api/webhooks/{match,payments}`, `/api/health`.

---

## Data model

Highlights of the schema:

- `User` / `UserProfile` / `Consent` / `Session` / `DeviceFingerprint` / `RiskProfile`
- `Game` (carries `ratingConfig`, `houseConfig`, `statPriors`) / `GameAccount` / `MatchResult`
- `SkillRating` (carries the distribution map) / `SkillRatingEvent` (explained deltas)
- `Challenge` (carries `targetWinProbability`, `houseMarginBps`) / `ChallengeEntry`
  (freezes `targets`, `modelledWinProbability`, `expectedMarginBps`)
- `Wallet` / `LedgerAccount` / `LedgerTransaction` / `LedgerEntry`
- `WithdrawalRequest` / `VerificationCase` / `VerificationEvidence` / `FraudFlag`
- `Partner` / `Referral` / `Notification` / `SupportTicket` / `PromoCampaign`
- `AuditLog` (append-only) / `JurisdictionRule` / `PlatformSetting` / `WebhookEvent`

Timestamps everywhere; soft deletes where users can remove something but
compliance requires retention. Financial and audit records are never deleted.

---

## Testing

```bash
npm test              # 220 tests
npm run typecheck
npm run lint
```

| Suite | Covers |
|---|---|
| `money` | Integer-cent arithmetic, rake, prize splits that conserve every cent |
| `stats` | Normal/lognormal fits, quantile round-trips, **sandbag resistance**, shrinkage |
| `house` | Economics, margin inversion, joint probability, portfolio exposure, guard rails |
| `engine` | Rating updates, benchmarks, tiers, explanation generation |
| `objectives` | Target resolution across all three modes, evaluation, edge cases |
| `compliance` | Jurisdiction rules, risk engine, RBAC, password policy |
| `ledger` | *(Postgres)* Double-entry invariants, idempotency, overdraft prevention, reversals |
| `challenge-flow` | *(Postgres)* Full loop: link → rate → enter → verify → settle → withdraw |

Integration tests run against a real Postgres (`podium_test`) — the ledger's
guarantees come from transactions, constraints and serialisable isolation, none
of which a mock would exercise.

Writing these found four real bugs, all fixed: `parseObjectives` coercing
`undefined` into a stat literally named `"undefined"`; the mock OAuth adapter
truncating credentials so distinct users collided on one game account; the entry
path telling a returning player "this challenge is full" instead of "you have
already entered"; and a PRNG stream in the seed coupling outcome draws to
unrelated sampling.

---

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `DATABASE_URL` | — | Required |
| `REDIS_URL` | `redis://localhost:6379` | Optional — degrades gracefully |
| `AUTH_SECRET` | — | 32+ chars, required |
| `ENCRYPTION_KEY` | — | 32+ chars, required. AES-256-GCM for connector tokens |
| `PAYMENTS_PROVIDER` | `mock` | `mock` \| `stripe` |
| `CONNECTOR_MODE` | `mock` | `mock` \| `live` |
| `MATCH_WEBHOOK_SECRET` | — | HMAC key for inbound match webhooks |
| `EMAIL_PROVIDER` | `console` | `console` \| `smtp` |

Env is validated by Zod at boot — a half-configured deployment fails loudly
instead of mysteriously three layers down.

---

## What is mocked, and why

Everything requiring live third-party credentials or a compliance sign-off ships
as a **mockable abstraction behind a production-ready interface**:

| Area | Shipped | Production path |
|---|---|---|
| Payments | In-process mock; realistic decline rates, async payout settlement, signed webhooks | `StripePaymentsProvider` implemented; live payouts gated behind an explicit capability flag |
| Game data | Deterministic synthetic adapters per title | Register a live adapter in the connector registry |
| Identity verification | Reviewable placeholder queue; no documents collected | Wire a KYC provider behind the same decision points |
| Email | Renders to stdout | SMTP/ESP behind the same seam |
| Push | Records the notification, checks device registration | FCM/APNs |
| Social sign-in | Buttons present, disabled with an explanation | OAuth providers |

The mock payments provider deliberately fails ~4% of confirmations and ~3% of
payouts so the failure paths stay exercised in development rather than being
discovered in production.

---

## Licence

Unlicensed / all rights reserved — this is a private product build.
