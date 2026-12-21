# PROGRESS_AND_TODO — metra-market (rebranded to Mzansi Marketplace)

Authoritative resume file. Read this alone to continue without re-deriving context.

## Task in flight — STATE: rebrand DONE + deployed + verified (2026-12-21)

**Project:** `C:\Users\Thando Hlomuka\Desktop\Projects\metra-market`
(the canonical copy — deploy-linked via `.vercel/`, ahead of the stale duplicate
`C:\Users\Thando Hlomuka\metra-market`, which is an old ancestor commit — **do not touch**).
GitHub: `ThandoHlomuka/metra-market`, branch **master**, head = this session's ledger commit.

### What was done (this session)
1. **Rebrand sweep** — commit `c1c9d58`: "Metra Market" → "Mzansi Marketplace"
   across all visitor-facing copy: titles, meta/OG, JSON-LD, headers/footers,
   hero, emails' display name, admin UI, README, package.json
   (name → `mzansi-marketplace`), robots.txt, .env.example.
   27 files, 188/188 line replacements. Verification: 0 display-brand leftovers
   outside intentionally-kept files; `node --check` on all changed JS = 0 errors;
   package.json parses.
2. **Deploy blocker fix** — commit `432edf2`: `vercel.json` headers used a raw-regex
   `source` pattern Vercel now rejects → replaced with path-to-regexp
   `/:file.js` + `/:file.css` (same Cache-Control value). This was why **no deploy
   had succeeded for 128 days**.
3. **Production deploy** — `vercel --prod --yes` succeeded (READY, alias
   `metramarket.co.za`). Deployment URL:
   `https://metra-market-29i4v5dac-thandohlomukas-projects.vercel.app`
4. **Guard** — `scripts/check-vercel-config.mjs` (PROVEN: exit 0 on current config,
   exit 1 on the old broken pattern) + `REGRESSIONS.md` row 1.
5. **Visual verification** — local `vercel dev`, 3 Playwright screenshots
   (home/shop/admin), read back: header wordmark, hero "Welcome to Mzansi
   Marketplace", About, footer, shop breadcrumb, admin login + page titles all
   show the new brand; zero old-brand text anywhere visible.
   **Live remote verification (2026-12-21):** `https://metra-market.vercel.app/`
   → 200, contains "Mzansi Marketplace", zero "Metra Market", correct title.
   This public alias is the URL to use for future content checks.

### Intentionally UNCHANGED (user decision: "everything except live infra")
- All `metramarket.co.za` refs (user: "focus on the design, I will attach a domain later")
- Mailgun sending domain `mg.metramarket.co.za` + `X-Mailgun-Tag: metra-market`
- BobGo `platform: 'metra-market'`, `MetraMarket/1.0` User-Agents
- Vercel project name + GitHub repo name (`metra-market`)
- ALL localStorage/sessionStorage keys (`metraCart`, `metraOrders`, …) — renaming
  would wipe live users' carts/sessions/logins
- Coupon code **`METRA20`** (live promo — user may want `MZANSI20` later; their call)
- Dated fix/diagnostic `.md` records (history); README was updated
- `vercel.json` deprecated `name` property (warning only)

### Findings NOT acted on (infra/out of scope — flag to user)
1. ~~Vercel Deployment Protection~~ **CORRECTED 2026-12-21:** protection only
   gates deployment-specific URLs (`metra-market-<hash>-…vercel.app` →
   login). Production **aliases are public**: `https://metra-market.vercel.app`
   serves the site normally (verified 200 + new brand). No action needed.
2. **`metramarket.co.za` = Cloudflare 520** (DNS proxies to a dead origin —
   pre-existing; consistent with user deferring the domain). www alias also
   configured on Vercel.
3. ~~No auto-deploy~~ **CORRECTED 2026-12-21: auto-deploy IS wired.**
   Evidence: push of `d231a67` created production deployment
   `zd2w3eajf` 5 min later with no manual command. (The 128-day gap was
   simply no pushes.) After a push, production updates by itself; run
   `vercel --prod --yes` only for a manual/re-deploy. Gate order:
   `node scripts/check-vercel-config.mjs` → push.
4. Pre-existing site bugs seen during verification (not touched): "Someone just
   purchased **undefined**!" toast; empty product grid under local `vercel dev`
   (API/env — deployed site previously had products); CDN SRI digest failures
   (cdnjs crypto-js / font-awesome); CSP blocks chart.js + facebook SDK on admin.

### Session-state constraints (pinned)
- Commit as `Thando Hlomuka <thandohlomuka8@gmail.com>`; branch **master**.
- Money-costing actions need explicit approval (this session: none — Vercel free).
- No subagents by default; screenshot protocol (fresh filename → dimension check →
  pixel-scan fallback — **the Read tool served stale images twice this session**;
  pixel ground-truth confirmed the admin capture was correct).
- Process hygiene: kill orphans at task end (verified clean: no edge, port 3000 free).

## Next concrete action
1. Nothing required — rebrand is live and verified at
   **https://metra-market.vercel.app/** (public production alias).
2. When the user attaches a domain: fix the Cloudflare origin (520), point DNS
   at Vercel, then confirm `https://metramarket.co.za/` serves the site
   (aliases are already configured and public — no Vercel setting changes needed).
3. Optional, user's call: rename coupon `METRA20` → `MZANSI20`; fix the
   pre-existing bugs listed above (undefined-purchase toast, CDN SRI, CSP).
