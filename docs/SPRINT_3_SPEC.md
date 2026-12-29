# Triage — Sprint 3 Spec (Production Hardening, Warm Obsidian Craft & First-Party CRM Foundations)

> **Repo:** `TanmayJain-dev/triage-crm` (`main` @ `f4f6d3a`)  
> **Live Prod:** `https://triage-crm.tanmayjain.workers.dev` (Cloudflare Workers Free + Neon Postgres 16 `ap-southeast-1`, `0.25 CU`, **17 tables** live incl. `auth_rate_limits`)  
> **Hardware Budget:** Intel Core i3-3217U (no AES-NI), ~3.8 GB RAM, spinning HDD. Zero per-row `backdrop-filter`, lazy-loaded heavy chunks.  
> **Source:** Synthesized from 3-agent `/swarm` audit (`ux-critic`, `prd-auditor`, `sec-sync-qa`) + Tanmay's locked product decisions (2026-12-29).

---

## 0. Tanmay's Locked Product Decisions (Do NOT Override)
1. **Dark Palette = Option A (Warm Obsidian + Burnished Brass)** + matching warm `Paper` light theme — **WCAG AA `>= 4.5:1` on ALL text tiers including `ink-3`!**
2. **Editorial yet usable `Today` home screen** — calm greeting + concise summary line + slightly roomier rows, inspired by Dex / Things 3 / Mesh.
3. **ZERO engineering jargon anywhere in user-facing UI** — purge `"zero per-row blur"`, `"durability: strict"`, `"strict IndexedDB"`, `"strict outbox"`, `"zero extra database tables"`, `"OWNER_PASSWORD in Cloudflare secrets"`, raw `v1`/`v2` DB versions, and live `"Simulate conflict"` button (move to `?debug=1` only).
4. **Auto-collapse main sidebar in `Notes` and `Canvas`** (icon-rail or collapsed drawer with 1-click expand toggle) so `1366×768` laptops never suffer double sidebars.
5. **Remove external `TJStats` script from Triage** (`apps/web/index.html:11` + drop `tjstats.vercel.app` from CSP). Triage becomes the **new, better first-party analytics hub** under **`Projects → Analytics`** (build clean read-only / setup-ready Analytics tab shell in Sprint 3; wire multi-site ingestion endpoint in Sprint 4 to replace `tjstats.vercel.app`).
6. **Drop `CampusIQ` dependency** (Render free-tier fatigue). Replace future academic vision with **`Academics` History & Document Vault** (`Results` from Nursery → School → College + `Certificates` vault backed by Google Drive — documented for Sprint 4 once Tanmay gathers his documents; do NOT build fake data for it in Sprint 3!).

---

## 1. CRITICAL / HIGH Production Blockers to Fix (Must Pass Before Real Personal Data)

### 1.1 Real CSP & Security Headers on HTML/SPA Assets (`apps/web/public/_headers` + `tldraw` assets)
- **`apps/api/wrangler.jsonc:11`** uses `"run_worker_first": ["/api/*"]`, so `/`, `/index.html`, `/assets/*`, and `/sw.js` bypass Worker CSP headers completely!
- Create **`apps/web/public/_headers`** mirroring security headers on `/*`:
  - `Content-Security-Policy`: `default-src 'self'; img-src 'self' data: blob:; connect-src 'self' https://www.googleapis.com; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; worker-src 'self' blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
  - `X-Frame-Options: DENY`
- Remove `<script defer src="https://tjstats.vercel.app/sdk.js" data-site="triage"></script>` from **`apps/web/index.html:11`**, and remove `https://tjstats.vercel.app` from `CSP_POLICY` in **`apps/api/src/index.ts:22-23`**.
- **Check `tldraw 5.7` external CDN (`cdn.tldraw.com`):** Add `getAssetUrlsByImport` / `@tldraw/assets` (or allow `https://cdn.tldraw.com` in `img-src`/`font-src`/`connect-src` ONLY if self-hosting `@tldraw/assets` inflates static assets excessively — prefer self-hosted `public/tldraw/` or explicit documented fallback). Verify zero CSP errors when opening `Canvas Studio`!

### 1.2 Server-Side Entity Validation in `pushOps` (`packages/shared/src/sync.ts`, `apps/api/src/sync/engine.ts`)
- Currently `op.patch` is `z.record(z.unknown())` written straight to Postgres!
- Validate every **merged** entity inside `pushOps` against `ItemSchema` / `NoteSchema` / `ProjectSchema` / `CaptureSchema` / `AttachmentSchema` (rejecting oversized `bodyMd`, invalid `priority`, spoofed `conflictDetails`, and non-`http(s)` URLs).
- In `ProjectsView.tsx` (and `AttentionView.tsx` / `InspectorPane.tsx`), guard every external `<a href={...}>` with `safeExternalUrl(url)` (`^https?://` only — never `javascript:`!).

### 1.3 Fix `auth_rate_limits` Self-DoS & 3× DB Connections (`apps/api/src/auth/routes.ts`)
- `pw:global` (20 failures from rotating IPs locks owner out indefinitely!) → **remove hard global lockout**; keep per-IP limit (`5` failures / `15 min` → `15 min` lockout) + subtle progressive delay on high global failure counts so attacker can never permanently lock out the owner.
- Collapse `lockCheck` + `recordFailure` into **one single `withPgClient` transaction** (instead of 3 parallel TCP/TLS Postgres clients per failed login!).
- Add `POST /api/auth/sessions/revoke-all` (authenticated) + button in `SettingsDrawer` (`"Sign out all devices"`) so rotating `OWNER_PASSWORD` immediately kills old 30-day sessions!
- Apply shared rate limiter + `.catch(() => null)` JSON/Zod validation on `/recover`, `/register/options`, `/login/options`, `/login/verify`; enforce `MAX_ACTIVE_SESSIONS` cap in `/recover` too.
- Update `README.md` to document `0002_auth_rate_limits.sql`.
- Add `c.set('pgClient', ...)` / reuse auth client in `requireAuth` so protected endpoints open **1** Postgres connection instead of 2, and throttle `UPDATE sessions SET last_used_at` (only update when older than 1 hour!).

### 1.4 Durable Offline Sync, Crash Recovery & Visible Recovery UI (`dexie.ts`, `App.tsx`, `AttentionView.tsx`, `SettingsDrawer.tsx`)
- **`inFlight: 1` crash recovery:** On app bootstrap (BEFORE first sync), reset all stuck `inFlight: 1 -> 0` in Dexie outbox (safe because server deduplicates via `applied_ops.op_id`!).
- **Surface `rejectedOps` & stalled ops (`attempts >= 5`):** Import and render `getRejectedOps()` + stalled outbox count with **Inspect / Retry / Export JSON / Dismiss** controls inside `SettingsDrawer` and an alert strip in `AttentionView` when non-empty.
- **Fix `hydrateFromSnapshot` (`dexie.ts:450-460`):** Default `version: op.baseVersion === 0 ? 1 : op.baseVersion` when `!current`, and never resurrect server-deleted rows from partial updates (convert into a local conflict notice instead).
- **Honor `429 Retry-After`**, loop past 10 pull pages if `hasMore`, stop `handleResolveConflict` & `handleUndoAiPlan` cleanly with an error toast when the live server request fails (never silently fall through to local mutations or dismiss toast!).
- **IST local date helper:** Replace UTC `.toISOString().slice(0, 10)` quick-add/default date math (`App.tsx:313`, `CaptureSheet.tsx:26`) with local timezone `YYYY-MM-DD` helper so dates are never off by 1 day between `00:00–05:30 IST`.

### 1.5 Mobile `<768px` Broken Routing & Capture Loop (`App.tsx`, `MobileAgenda.tsx`, `AttentionView.tsx`)
- **CRITICAL FIX:** Currently `<MobileAgenda>` sits inside `flex md:hidden` while `Roadmap`, `Notes`, `Canvas`, and `Projects` sit inside `hidden md:flex` — tapping `Notes` / `More → Roadmap / Canvas / Projects` on a phone does nothing visible!
- Fix responsive layout in `App.tsx` so `<768px` renders the actual selected view (`Today` uses `MobileAgenda`, `Inbox` renders `AttentionView` with captures + conflicts, `Notes` renders `NotesPdfView` with mobile note picker, `Roadmap` / `Canvas` / `Projects` render mobile-friendly layouts + bottom nav!).
- Wire **7-day strip** in `MobileAgenda` to actually filter items by date + show tiny workload dots under days with deadlines; enforce `44×44px` tap targets; handle `?inbox=shared` and `?error=1` redirects cleanly with toast feedback!
- Finish **Capture lifecycle** in `AttentionView`: add **`Convert to item`**, **`Convert to note`**, **`Dismiss / Delete`** buttons + display `sourceUrl` (sanitized `http(s)`).
- Surface **`pendingBlobs`** (list captured shared files with **Preview / Download / Delete** — no more write-only black hole!).

### 1.6 `NotesPdfView`, `CanvasStudio`, `AiConsoleModal` & `sw.js` Fixes
- **`CanvasStudio.tsx`:**
  - **Fix stale `baseVersion` conflict storm!** Store latest `activeCanvas` in a ref (or read current `version` from Dexie inside `onSaveCanvasNote`) so save #2 after `v1 -> v2` never sends `baseVersion: 1`!
  - **Preserve oversized `>240 KB` drafts locally** in `drafts` with clear message (`"Export SVG or remove embedded images to sync"`) instead of discarding on switch.
  - **Portal `Link record` popover** to `document.body` (`z-[2000]`) so `tldraw`'s style panel never covers it.
  - **Clean `ChartCardShape` CSV editor:** Collapse raw CSV behind an `"Edit data"` toggle so charts look crisp on canvas, and add `scrollbar-color` styling + theme-aware `PIE_COLORS`/line stroke for Paper mode!
  - **Tint `tldraw` canvas background** with `--color-background: var(--t-bg)` (keep required `"made with tldraw"` Hobby watermark completely untouched!).
  - **Add PNG export** alongside SVG export, plus **mobile `+ New` / rename / delete** canvas actions!
  - **Fix Canvas delete confirm button contrast** (`#0f0e0d` ink on `#e27a74` dark; `#fff` on `#b03632` paper).
- **`NotesPdfView.tsx` & `drive.ts`:**
  - Split `saveTimerRef` cleanup from `pdfBlobUrl` effect (opening/closing PDF currently cancels pending note autosave!).
  - Flush pending note save on note switch, unmount, `pagehide`, and `visibilitychange`.
  - Add inline **delete confirmation** + mobile note switcher (`< md`).
  - Fix Drive cache key (`new Date().toISOString()` busts Cache API every open — use `driveModifiedTime` or omit timestamp!).
  - Fix `putWithCacheCap` memory spike (track sizes via header/metadata instead of reading every PDF Blob into RAM!).
  - Sync `driveConnected` accurately (don't leave stale state) and add lightweight **Markdown preview toggle** (safe React rendering, zero `dangerouslySetInnerHTML`!).
- **`AiConsoleModal.tsx` & `apps/api/src/ai/routes.ts`:**
  - **FAIL CLOSED in `live` mode:** Only allow hardcoded demo plan fallback when `mode === 'demo'`; in `live` mode show the actual error (`401`, `409`, `500`) and disable Approve!
  - Add **15s `AbortController` timeout** on Gemini `fetch`, atomic status transitions (`executing` reset catch + `'undoing'` claim + allow undo on `'partial_error'`), align `buildLocalAiPreview` `SYSTEM:` string with backend, and wire `update_item` + `ask_clarification` cleanly!
- **`sw.js`:**
  - Bump to `triage-shell-v4`.
  - **Cache-first for immutable `/assets/*`** (never serve `index.html` fallback for `.js`/`.css`/font requests; verify `content-type` is not `text/html`).
  - Add 5s timeout on HTML nav fetch (lie-fi resilience), and avoid jarring unconditional `skipWaiting()` mid-session (expose update banner/reload prompt).
- **`scripts/apps-script-gmail.gs:34`:** Change `-label:Triage-Imported` → **`-label:"Triage/Imported"`** (fixes continuous Neon wake drain!).
- **`apps/api/src/webhooks/gmail.ts` & `telegram.ts` + `index.ts`:** Safe `http(s)` validation on `permalink`, non-backtracking HTML stripping, Zod-validate query/path UUIDs (`highWater`, `conflictId`, `proposalId`), reject oversized payloads before `c.req.json()`, and reply with helpful notice on captionless Telegram files/photos.
- **Low-RAM (`i3-3217U`) polish:** Load `note` summaries (strip heavy 240 KB Canvas `bodyMd` from `App` list state until selected), show Canvas diff summary in `ConflictCard` instead of rendering raw JSON twice!

---

## 2. Visual Hierarchy, Option A Palette & Copy Overhaul (`ux-critic` Verified AA!)

### Exact Option A Tokens — Warm Obsidian + Burnished Brass (`apps/web/src/styles/theme.css`)
- **Dark (`default` — recessed sidebar darker than canvas!):**
  - `--t-sidebar: #090908` · `--t-bg: #0f0e0d` · `--t-elevated: #171614`
  - `--t-surface: rgba(245, 239, 230, 0.045)` · `--t-hover: rgba(245, 239, 230, 0.05)` · `--t-active: rgba(245, 239, 230, 0.08)`
  - `--t-line: rgba(245, 239, 230, 0.08)` · `--t-line-strong: rgba(245, 239, 230, 0.14)`
  - `--t-ink-1: #f0ece4` (`16.37:1`) · `--t-ink-2: #b0aba1` (`8.44:1`) · **`--t-ink-3: #928d84`** (`5.85:1` bg / `4.57:1` elev+active ✅!)
  - `--t-primary-bg: #f0ece4` · `--t-primary-fg: #0f0e0d`
  - `--t-accent: #dbb26b` (strictly for Today line, Attention dot, milestone diamond, `:focus-visible` ring!)
  - `--t-ok: #52c08c` · `--t-warn: #dfa056` · `--t-danger: #e27a74` (`#0f0e0d` ink on filled danger button = `6.68:1`!)
- **Paper (Light):**
  - `--t-sidebar: #f2efe9` · `--t-bg: #faf8f4` · `--t-elevated: #ffffff`
  - `--t-surface: rgba(24, 24, 22, 0.035)` · `--t-hover: rgba(24, 24, 22, 0.04)` · `--t-active: rgba(24, 24, 22, 0.07)`
  - `--t-line: rgba(24, 24, 22, 0.08)` · `--t-line-strong: rgba(24, 24, 22, 0.14)`
  - `--t-ink-1: #181816` · `--t-ink-2: #54524c` · **`--t-ink-3: #646159`** (`5.83:1` bg / `4.78:1` rail+active ✅!)
  - `--t-primary-bg: #181816` · `--t-primary-fg: #faf8f4`
  - `--t-accent: #825812` (`5.90:1`) · `--t-ok: #1b734a` · `--t-warn: #9c5b14` · `--t-danger: #b03632`
- **Dynamic `<meta name="theme-color">`:** Sync `#0f0e0d` (obsidian) / `#faf8f4` (paper) in `App.tsx` on theme change!
- **Typography:** Import `@fontsource/ibm-plex-sans/600.css` in `main.tsx`. Sentence-case headings (`Overdue`, `Today`, `This week`, `Later`, `Buckets`) — kill screaming ALL-CAPS. Tight `-0.02em` heading tracking.
- **Global focus & tactile polish:** Replace bare `focus:outline-none` with crisp `:focus-visible` (`2px solid var(--t-accent)`, `outline-offset: 2px`), `:active { transform: scale(0.98) }`, subtle top-edge specular hairline on drawers/modals/Kanban cards (`inset 0 1px 0 rgba(255,255,255,0.04)`), `motion/react` `layoutId` shared tab underlines + GPU `x` slide-over for `InspectorPane` & `SettingsDrawer` (`0ms` / `70ms` fast `CommandPalette`!).
- **View fixes:**
  - `Header.tsx`: Show accurate per-view count (`Today` date, `Notes` count, `Canvas` count, `Projects` count — kill `"6 active"` bug!). Add clearable active bucket chip.
  - **Editorial `TodayView`:** Calm warm greeting (`"Good morning, Tanmay"` / afternoon / evening based on local hour) + crisp summary line (`2 due today · 1 overdue · 3 this week`), quick-add, optical checkbox alignment, subtle `2px` left bucket indicator on active row, keyboard chords (`J/K`, `X`, `Enter`, `C`, `/`, `G` + `T/R/A/N/C/P`).
  - **Auto-collapse main sidebar** when entering `Notes` or `Canvas` (1-click toggle back to `220px`).
  - **Human copy only:** Remove `"Zero per-row blur"`, `"durability: strict"`, `"strict IndexedDB"`, `"strict outbox"`, `"zero extra database tables"`, `"OWNER_PASSWORD in Cloudflare secrets"`, raw `v1`/`v2` DB tags (replace with relative time like `2h ago` / first-line snippet!).
  - **`Projects` tab switcher:** Add **`Directory | Analytics`** underline switcher — `Directory` distinguishes `Active` (steel/neutral), `Shipped` (emerald), `Paused` (amber), `Archived` (muted) + adds **`Open items`** count column + hover-revealed Edit/Delete + delete confirm! **`Analytics`** renders a clean, honest first-party placeholder panel (zero fake metrics!) ready for Sprint 4 native multi-site analytics replacing `tjstats.vercel.app`.
  - **`Attention`:** Move `Simulate conflict` behind `?debug=1` only. Add clean source badges (`Telegram`, `Gmail`, `Share`, `Paste`).
  - **`Roadmap`:** Add `onDragOver` drop-column highlight ring on Kanban, subtle vertical gridlines on Timeline, hover-revealed quick-move arrow, quiet `Done` empty state.
  - **`InspectorPane`:** Hairline property rows (`Status`, `Bucket`, `Due`, `Priority`, **Linked Project** selector), move `Sync` cursor under subtle footnote.
  - **`AuthGate`:** Clean minimal Triage geometric mark, theme toggle in top-right, `max-w-[360px]`, proper `<label>`, surface `weakPasswordWarning` cleanly in plain language (`"Tip: consider using a longer passphrase in Settings."`), zero dev jargon.
  - **`CommandPalette`:** Search note `bodyMd` + `captures` too, focus selected project when clicked.

---

## 3. Out of Scope for Sprint 3 (Documented for Sprint 4+)
- Multi-site first-party Analytics ingestion API (`/api/analytics/*` + D1/Neon rollups + Telegram daily digest) replacing `tjstats.vercel.app`.
- Google OAuth (`Personal` mode) + refresh flow + `uploadFileToDrive` + `tldraw` Drive-backed `TLAssetStore` (unlimited Canvas images/PDFs!).
- **`Academics` History & Document Vault** (Nursery → School → College `Results` + searchable `Certificates` archive backed by Google Drive once Tanmay gathers his files).
- Google Calendar 2-way sync, Telegram photo/PDF Drive upload, GitHub/Vercel live repo status.
- **`CampusIQ` integration removed from roadmap** (Render free-tier exhaustion).

---

## 4. Acceptance Gate (Antigravity Verifies After Ingest)
- [ ] `bun test packages/shared apps/api scripts` passes (add unit tests for: `pushOps` Zod rejection of `javascript:` URLs + oversized `bodyMd`, `auth_rate_limits` atomic check, `isLocalDateIso` IST helper, `safeExternalUrl`, `inFlight` recovery helper).
- [ ] `bun run typecheck` passes across all 3 packages.
- [ ] `bun run --cwd apps/web build` passes with `VITE_TLDRAW_LICENSE_KEY` embedded cleanly (`CanvasStudio` stays lazy-loaded separate chunk).
- [ ] Zero forbidden patterns: zero `tjstats.vercel.app` references, zero `framer-motion` imports, zero `dangerouslySetInnerHTML`, zero emojis, zero per-row `backdrop-filter`, zero dev-jargon strings in UI components.
- [ ] Deployed live QA on `https://triage-crm.tanmayjain.workers.dev` at `390×844`, `820×1180`, `1366×768`, and `1440×900` (Dark + Paper): real CSP headers verified on `/`, `0` console/CSP errors, working mobile tab switching across all views, `Notes` auto-collapsed sidebar, `Canvas` `Link record` popover un-occluded + PNG export + stale-version conflict fix!
