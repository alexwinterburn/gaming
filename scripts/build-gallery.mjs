import { readFile, writeFile, readdir } from "node:fs/promises";
import { basename } from "node:path";

/**
 * Builds a self-contained contact sheet of the captured screens.
 *
 * Everything is inlined as data URIs because the artifact host blocks external
 * requests. Thumbnails are embedded in the markup; full captures live in a JS
 * map and are only attached to the lightbox on demand, so first paint stays
 * light despite the page carrying a few megabytes of imagery.
 *
 *   node scripts/build-gallery.mjs <shotsDir> <galleryDir> <outFile>
 */

const SHOTS = process.argv[2] ?? "/tmp/shots";
const GALLERY = process.argv[3] ?? "/tmp/gallery";
const OUT = process.argv[4] ?? "/tmp/podium-gallery.html";

/** Notes worth reading next to a specific plate. Absent = no note. */
const NOTES = {
  home: "The pitch in one screen: personalised targets, live challenges with real entry/prize, and the rating explainer showing why a rating moved.",
  "how-it-works":
    "Eight steps end to end, including the worked benchmark calculation and an explicit list of the cases where the platform says no.",
  "legal-compliance":
    "Per-market table generated from the same rule module the app enforces at sign-up — open markets, minimum ages, KYC thresholds, daily caps.",
  "signup-eligibility":
    "The age and jurisdiction gate running live. Washington is selected, so paid entry is switched off and the reason is stated before an account exists.",
  "app-dashboard":
    "Balance split three ways, live entries with frozen targets, and every rating change carrying a plain-English breakdown of which stat moved it.",
  "app-challenge-detail":
    "The signature screen. A benchmark challenge: the target solved from this player's own distribution, their honest odds, the payout multiple against their break-even, and the full derivation — average, proven best, sample count.",
  "app-challenge-tournament":
    "Same machinery, different framing. A tournament pays by placement, so clearing every target is a floor rather than the win condition — and the panel says so instead of quoting it as a win chance.",
  "app-wallet":
    "The transaction list is the double-entry ledger filtered to this player's accounts, not a separate summary that could drift from it.",
  "app-withdraw":
    "Every compliance check is shown with its result. A held payout tells the player exactly which check is blocking it.",
  "app-link-games":
    "Read-only match-history access per title, with what the platform can and cannot do spelled out.",
  "admin-overview": "Queue depths first, then money, then players. Ledger imbalance would preempt all of it.",
  "admin-model":
    "Where the pricing model is held to account: open exposure with variance, the reliability curve comparing quoted against realised, Brier and skill scores, and expected versus realised margin in cents.",
  "admin-wallets":
    "System account balances and the raw transaction stream. Negative platform accounts are expected — they are the counterparty to player funds.",
  "admin-verifications":
    "Cases arrive with the automated checks already run and discrepancies pre-computed. Hard failures are called out separately.",
  "admin-payouts":
    "Each request carries the compliance checks captured when it was made, plus the player's deposit and withdrawal history.",
  "admin-fraud": "Risk findings with the evidence that produced them. Confirming a case restricts the account and freezes the wallet.",
  "admin-analytics": "Funnel, retention cohorts and cohort economics. Revenue means rake — prize money is pass-through, not income.",
  "admin-audit": "Append-only. Money and access actions are tinted so they stand out in a scan.",
  "admin-settings": "Jurisdiction rules editable per market without a deploy, alongside the shipped defaults.",
  "admin-challenges":
    "The builder prices as you type: implied hit rate, expected payout and expected margin, and it blocks publishing anything that loses money in expectation.",
  "m-app-dashboard": "Thumb-reachable bottom tabs, balance always visible, large touch targets.",
};

/** Order and copy for the surface groups. */
const GROUPS = [
  {
    key: "Public site",
    blurb: "Marketing, pricing, compliance and the sign-up gate. No session required.",
  },
  {
    key: "Player app",
    blurb: "Signed in as NovaStrike — 22 verified Valorant matches, an established rating, live entries.",
  },
  {
    key: "Admin console",
    blurb: "Signed in as the super admin. Operations queues, money, content and the pricing model.",
  },
  {
    key: "Mobile",
    blurb: "390 × 844, the viewport the player app is actually designed for.",
  },
];

async function dataUri(path) {
  const buf = await readFile(path);
  return `data:image/webp;base64,${buf.toString("base64")}`;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

async function main() {
  const manifest = JSON.parse(await readFile(`${SHOTS}/manifest.json`, "utf8"));
  const meta = JSON.parse(await readFile(`${GALLERY}/meta.json`, "utf8"));
  const files = new Set((await readdir(GALLERY)).map((f) => basename(f)));

  const plates = [];
  for (const item of manifest) {
    const slug = item.slug;
    if (!files.has(`${slug}.webp`)) continue;
    plates.push({
      ...item,
      note: NOTES[slug] ?? null,
      dims: meta[slug] ?? null,
      thumb: await dataUri(`${GALLERY}/${slug}.thumb.webp`),
      full: await dataUri(`${GALLERY}/${slug}.webp`),
    });
  }

  const fullMap = Object.fromEntries(plates.map((p) => [p.slug, p.full]));

  const sections = GROUPS.map((group) => {
    const items = plates.filter((p) => p.group === group.key);
    if (items.length === 0) return "";

    const cards = items
      .map(
        (p) => `
        <button class="plate" type="button" data-slug="${esc(p.slug)}"
                aria-label="Open ${esc(p.title)}">
          <span class="plate__frame">
            <img src="${p.thumb}" alt="" loading="lazy" decoding="async" />
          </span>
          <span class="plate__meta">
            <span class="plate__title">${esc(p.title)}</span>
            <span class="plate__route">${esc(p.path)}</span>
            <span class="plate__dims">${p.dims ? `${p.dims.w}&thinsp;×&thinsp;${p.dims.h}` : ""}</span>
          </span>
        </button>`,
      )
      .join("");

    return `
      <section class="surface" id="${esc(group.key.toLowerCase().replace(/\s+/g, "-"))}">
        <header class="surface__head">
          <h2>${esc(group.key)}</h2>
          <p class="surface__blurb">${esc(group.blurb)}</p>
          <span class="surface__count">${items.length} screens</span>
        </header>
        <div class="sheet">${cards}</div>
      </section>`;
  }).join("");

  const navLinks = GROUPS.filter((g) => plates.some((p) => p.group === g.key))
    .map((g) => {
      const n = plates.filter((p) => p.group === g.key).length;
      return `<a href="#${esc(g.key.toLowerCase().replace(/\s+/g, "-"))}"><span>${esc(g.key)}</span><span class="rail__n">${n}</span></a>`;
    })
    .join("");

  const lightboxData = plates.map((p) => ({
    slug: p.slug,
    title: p.title,
    path: p.path,
    group: p.group,
    note: p.note,
    dims: p.dims,
  }));

  const html = `<title>Podium — screen review</title>
<style>
  /* ---------------------------------------------------------------- tokens */
  :root {
    color-scheme: light dark;

    --paper:      #E7EAEF;
    --card:       #FFFFFF;
    --ink:        #141920;
    --ink-soft:   #55606F;
    --ink-faint:  #8A94A3;
    --rule:       #CBD2DC;
    --rule-soft:  #DDE2E9;
    --accent:     #B0501C;
    --accent-ink: #7C3811;
    --accent-wash:#F4E2D6;
    --shadow:     0 1px 2px rgba(20,25,32,.07), 0 12px 28px -14px rgba(20,25,32,.30);

    --sans: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    --mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;

    --gap: clamp(1rem, 2.2vw, 1.75rem);
  }

  @media (prefers-color-scheme: dark) {
    :root {
      --paper:      #0D1015;
      --card:       #161B23;
      --ink:        #E4E9F0;
      --ink-soft:   #9AA5B4;
      --ink-faint:  #6B7686;
      --rule:       #2A323E;
      --rule-soft:  #212934;
      --accent:     #E08343;
      --accent-ink: #F0A874;
      --accent-wash:#2A1D14;
      --shadow:     0 1px 2px rgba(0,0,0,.5), 0 16px 34px -16px rgba(0,0,0,.75);
    }
  }
  /* The viewer's own toggle must win over the OS preference, both ways. */
  :root[data-theme="light"] {
    --paper:#E7EAEF; --card:#FFFFFF; --ink:#141920; --ink-soft:#55606F; --ink-faint:#8A94A3;
    --rule:#CBD2DC; --rule-soft:#DDE2E9; --accent:#B0501C; --accent-ink:#7C3811; --accent-wash:#F4E2D6;
    --shadow:0 1px 2px rgba(20,25,32,.07), 0 12px 28px -14px rgba(20,25,32,.30);
  }
  :root[data-theme="dark"] {
    --paper:#0D1015; --card:#161B23; --ink:#E4E9F0; --ink-soft:#9AA5B4; --ink-faint:#6B7686;
    --rule:#2A323E; --rule-soft:#212934; --accent:#E08343; --accent-ink:#F0A874; --accent-wash:#2A1D14;
    --shadow:0 1px 2px rgba(0,0,0,.5), 0 16px 34px -16px rgba(0,0,0,.75);
  }

  * { box-sizing: border-box; }

  body {
    margin: 0;
    background: var(--paper);
    color: var(--ink);
    font-family: var(--sans);
    font-size: 16px;
    line-height: 1.55;
    -webkit-font-smoothing: antialiased;
  }

  .wrap {
    max-width: 1500px;
    margin: 0 auto;
    padding: clamp(1.5rem, 4vw, 3.5rem) clamp(1rem, 3vw, 2.5rem) 6rem;
    display: grid;
    grid-template-columns: 1fr;
    gap: var(--gap);
  }
  @media (min-width: 1080px) {
    .wrap { grid-template-columns: 210px minmax(0, 1fr); align-items: start; }
  }

  /* ------------------------------------------------------------- masthead */
  .masthead { grid-column: 1 / -1; border-bottom: 1px solid var(--rule); padding-bottom: 1.5rem; }
  .kicker {
    font-family: var(--mono);
    font-size: .6875rem;
    letter-spacing: .16em;
    text-transform: uppercase;
    color: var(--accent);
    margin: 0 0 .75rem;
  }
  .masthead h1 {
    margin: 0;
    font-size: clamp(1.9rem, 4.2vw, 3rem);
    line-height: 1.04;
    letter-spacing: -.028em;
    font-weight: 680;
    text-wrap: balance;
  }
  .lede {
    margin: .9rem 0 0;
    max-width: 62ch;
    color: var(--ink-soft);
    font-size: clamp(.95rem, 1.4vw, 1.05rem);
    text-wrap: pretty;
  }
  .facts {
    margin: 1.5rem 0 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-wrap: wrap;
    gap: .5rem 1.75rem;
    font-family: var(--mono);
    font-size: .75rem;
    color: var(--ink-faint);
    font-variant-numeric: tabular-nums;
  }
  .facts b { color: var(--ink); font-weight: 620; }

  /* ----------------------------------------------------------------- rail */
  .rail { position: sticky; top: 1.5rem; display: none; }
  @media (min-width: 1080px) { .rail { display: block; } }
  .rail__label {
    font-family: var(--mono);
    font-size: .625rem;
    letter-spacing: .16em;
    text-transform: uppercase;
    color: var(--ink-faint);
    margin: 0 0 .6rem;
  }
  .rail a {
    display: flex;
    justify-content: space-between;
    gap: .5rem;
    padding: .5rem 0;
    border-bottom: 1px solid var(--rule-soft);
    color: var(--ink-soft);
    text-decoration: none;
    font-size: .875rem;
  }
  .rail a:hover { color: var(--accent); }
  .rail__n { font-family: var(--mono); font-size: .75rem; color: var(--ink-faint); font-variant-numeric: tabular-nums; }

  .runbook {
    margin-top: 1.75rem;
    padding: .9rem 1rem;
    border: 1px solid var(--rule);
    border-left: 3px solid var(--accent);
    background: var(--card);
    border-radius: 3px;
  }
  .runbook p { margin: 0 0 .5rem; font-size: .8125rem; color: var(--ink-soft); }
  .runbook code {
    display: block;
    font-family: var(--mono);
    font-size: .6875rem;
    color: var(--ink);
    line-height: 1.85;
    word-break: break-all;
  }

  /* -------------------------------------------------------------- surface */
  .stack { display: grid; gap: clamp(2.5rem, 5vw, 4rem); min-width: 0; }
  .surface { scroll-margin-top: 1.5rem; }
  .surface__head {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 0 1rem;
    align-items: baseline;
    padding-bottom: .85rem;
    border-bottom: 1px solid var(--rule);
    margin-bottom: 1.5rem;
  }
  .surface__head h2 {
    margin: 0;
    font-size: 1.35rem;
    letter-spacing: -.018em;
    font-weight: 640;
  }
  .surface__blurb {
    grid-column: 1 / -1;
    margin: .4rem 0 0;
    max-width: 70ch;
    font-size: .875rem;
    color: var(--ink-soft);
    text-wrap: pretty;
  }
  .surface__count {
    font-family: var(--mono);
    font-size: .6875rem;
    letter-spacing: .1em;
    text-transform: uppercase;
    color: var(--ink-faint);
    white-space: nowrap;
  }

  /* ---------------------------------------------------------------- sheet */
  .sheet {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
    gap: var(--gap);
  }

  .plate {
    display: grid;
    gap: 0;
    padding: 0;
    border: 1px solid var(--rule);
    background: var(--card);
    border-radius: 4px;
    box-shadow: var(--shadow);
    cursor: pointer;
    text-align: left;
    font: inherit;
    color: inherit;
    overflow: hidden;
    transition: transform .18s ease, border-color .18s ease, box-shadow .18s ease;
  }
  .plate:hover, .plate:focus-visible {
    transform: translateY(-2px);
    border-color: var(--accent);
    box-shadow: 0 1px 2px rgba(0,0,0,.08), 0 18px 34px -16px rgba(0,0,0,.45);
  }
  .plate:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }

  .plate__frame {
    display: block;
    background: #0B0D12;
    border-bottom: 1px solid var(--rule);
    aspect-ratio: 22 / 15;
    overflow: hidden;
  }
  .plate__frame img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: top center; }

  .plate__meta { display: grid; gap: .15rem; padding: .7rem .8rem .75rem; }
  .plate__title { font-size: .8125rem; font-weight: 600; line-height: 1.35; text-wrap: pretty; }
  .plate__route {
    font-family: var(--mono);
    font-size: .6875rem;
    color: var(--accent);
    word-break: break-all;
  }
  .plate__dims {
    font-family: var(--mono);
    font-size: .625rem;
    color: var(--ink-faint);
    font-variant-numeric: tabular-nums;
  }

  /* ------------------------------------------------------------- lightbox */
  .lb {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: none;
    background: color-mix(in srgb, var(--paper) 88%, #000 12%);
    backdrop-filter: blur(6px);
  }
  .lb[open] { display: grid; grid-template-rows: auto minmax(0, 1fr); }

  .lb__bar {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: .4rem 1rem;
    padding: .85rem clamp(1rem, 3vw, 2rem);
    border-bottom: 1px solid var(--rule);
    background: var(--card);
  }
  .lb__title { font-size: .95rem; font-weight: 640; letter-spacing: -.01em; }
  .lb__route { font-family: var(--mono); font-size: .75rem; color: var(--accent); }
  .lb__pos {
    font-family: var(--mono);
    font-size: .6875rem;
    color: var(--ink-faint);
    font-variant-numeric: tabular-nums;
    margin-left: auto;
  }
  .lb__btns { display: flex; gap: .35rem; }
  .lb__btn {
    font: inherit;
    font-size: .8125rem;
    padding: .3rem .7rem;
    border: 1px solid var(--rule);
    background: transparent;
    color: var(--ink-soft);
    border-radius: 3px;
    cursor: pointer;
    line-height: 1.4;
  }
  .lb__btn:hover { border-color: var(--accent); color: var(--accent); }
  .lb__btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

  .lb__scroll { overflow: auto; padding: clamp(1rem, 3vw, 2rem); }
  .lb__inner { max-width: 1000px; margin: 0 auto; display: grid; gap: 1rem; }
  .lb__note {
    padding: .85rem 1rem;
    border: 1px solid var(--rule);
    border-left: 3px solid var(--accent);
    background: var(--accent-wash);
    color: var(--accent-ink);
    border-radius: 3px;
    font-size: .875rem;
    text-wrap: pretty;
  }
  .lb__img {
    display: block;
    width: 100%;
    height: auto;
    border: 1px solid var(--rule);
    border-radius: 3px;
    background: #0B0D12;
  }
  .lb__foot {
    font-family: var(--mono);
    font-size: .6875rem;
    color: var(--ink-faint);
    text-align: center;
    padding-bottom: 1rem;
  }

  @media (prefers-reduced-motion: reduce) {
    * { transition: none !important; animation: none !important; }
  }
</style>

<div class="wrap">
  <header class="masthead">
    <p class="kicker">Screen review · built and captured from the running app</p>
    <h1>Podium</h1>
    <p class="lede">
      Every page of the skill-based rewards platform, captured from the production build against the
      seeded database. Nothing here is a mockup — each plate is a real render with real data behind it.
      Click any plate for the full-height capture.
    </p>
    <ul class="facts">
      <li><b>${plates.length}</b> screens</li>
      <li><b>${GROUPS.filter((g) => plates.some((p) => p.group === g.key)).length}</b> surfaces</li>
      <li><b>220</b> tests passing</li>
      <li><b>174</b> seeded challenges</li>
      <li><b>1440×900</b> desktop · <b>390×844</b> mobile</li>
    </ul>
  </header>

  <nav class="rail" aria-label="Surfaces">
    <p class="rail__label">Surfaces</p>
    ${navLinks}
    <div class="runbook">
      <p>Run it yourself:</p>
      <code>docker compose up -d
npm install
npm run db:migrate
npm run db:seed
npm run dev</code>
      <p style="margin:.6rem 0 0">
        Sign in as <b>admin@podium.gg</b> or <b>nova@example.com</b>, password <b>PodiumDemo2026!</b>
      </p>
    </div>
  </nav>

  <main class="stack">${sections}</main>
</div>

<div class="lb" id="lightbox" role="dialog" aria-modal="true" aria-labelledby="lb-title">
  <div class="lb__bar">
    <span class="lb__title" id="lb-title"></span>
    <span class="lb__route" id="lb-route"></span>
    <span class="lb__pos" id="lb-pos"></span>
    <span class="lb__btns">
      <button class="lb__btn" type="button" id="lb-prev">← Prev</button>
      <button class="lb__btn" type="button" id="lb-next">Next →</button>
      <button class="lb__btn" type="button" id="lb-close">Close ✕</button>
    </span>
  </div>
  <div class="lb__scroll" id="lb-scroll">
    <div class="lb__inner">
      <p class="lb__note" id="lb-note" hidden></p>
      <img class="lb__img" id="lb-img" alt="" />
      <p class="lb__foot" id="lb-foot"></p>
    </div>
  </div>
</div>

<script>
  const PLATES = ${JSON.stringify(lightboxData)};
  const FULL = ${JSON.stringify(fullMap)};

  const lb = document.getElementById("lightbox");
  const elImg = document.getElementById("lb-img");
  const elTitle = document.getElementById("lb-title");
  const elRoute = document.getElementById("lb-route");
  const elPos = document.getElementById("lb-pos");
  const elNote = document.getElementById("lb-note");
  const elFoot = document.getElementById("lb-foot");
  const elScroll = document.getElementById("lb-scroll");

  let index = -1;
  let lastFocus = null;

  function show(i) {
    if (i < 0 || i >= PLATES.length) return;
    index = i;
    const p = PLATES[i];

    elTitle.textContent = p.title;
    elRoute.textContent = p.path;
    elPos.textContent = (i + 1) + " / " + PLATES.length + "  ·  " + p.group;
    elImg.alt = p.title + " — " + p.path;
    // Full captures are attached on demand so the initial render only decodes
    // the thumbnails.
    elImg.src = FULL[p.slug];

    if (p.note) { elNote.textContent = p.note; elNote.hidden = false; }
    else { elNote.hidden = true; }

    elFoot.textContent = p.dims
      ? "Captured at " + p.dims.w + " × " + p.dims.h + " — full page, no cropping"
      : "";

    lb.setAttribute("open", "");
    elScroll.scrollTop = 0;
    document.body.style.overflow = "hidden";
  }

  function close() {
    lb.removeAttribute("open");
    document.body.style.overflow = "";
    elImg.removeAttribute("src");
    if (lastFocus) lastFocus.focus();
  }

  document.querySelectorAll(".plate").forEach((btn) => {
    btn.addEventListener("click", () => {
      lastFocus = btn;
      show(PLATES.findIndex((p) => p.slug === btn.dataset.slug));
    });
  });

  document.getElementById("lb-close").addEventListener("click", close);
  document.getElementById("lb-prev").addEventListener("click", () => show(Math.max(0, index - 1)));
  document.getElementById("lb-next").addEventListener("click", () => show(Math.min(PLATES.length - 1, index + 1)));

  lb.addEventListener("click", (e) => { if (e.target === lb) close(); });

  document.addEventListener("keydown", (e) => {
    if (!lb.hasAttribute("open")) return;
    if (e.key === "Escape") close();
    if (e.key === "ArrowLeft") show(Math.max(0, index - 1));
    if (e.key === "ArrowRight") show(Math.min(PLATES.length - 1, index + 1));
  });
</script>`;

  await writeFile(OUT, html);
  const kb = (Buffer.byteLength(html) / 1024 / 1024).toFixed(2);
  console.info(`${plates.length} plates → ${OUT} (${kb} MB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
