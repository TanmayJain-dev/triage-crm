# Gemini Web Build Task — Triage `v1a` MVP Monorepo

You are building the **complete, runnable, tested `v1a` MVP** of **Triage** — Tanmay Jain's strictly single-user, offline-first personal CRM / Life OS.

Everything locked after a 3-model adversarial critique (`Gemini Neon High`, `Claude Sonnet 5.6 High`, `ChatGPT Think`) is inside the attached `triage_context.zip`. **Do NOT re-architect locked decisions or add bloat.**

## Locked Inputs in `triage_context.zip`
- `docs/PRD.md` — authoritative reconciled specification (read this first!)
- `docs/design_demo.html` — approved **Champagne Gold Obsidian Glass** visual design reference (match this visual craft faithfully, using the **zero-blur CSS baseline** from `PRD.md` §4 so Intel HD 4000 / `i3-3217U` stays 60fps!)
- `package.json`, `tsconfig.base.json`, `.gitignore`
- `packages/shared/` — complete shared Zod schemas, `sync.ts`, `security.ts`, and `security.test.ts`
- `apps/api/package.json`, `tsconfig.json`, `wrangler.jsonc`, `.dev.vars.example`, `src/sync/engine.test.ts` (RED tests — make them pass GREEN!)
- `scripts/export-obsidian.test.mjs` (RED tests — make them pass GREEN!)

## Exact Files & Modules to Deliver

### 1. `apps/api/` (Hono + Cloudflare Workers Free + Hyperdrive + per-request `pg.Client`)
- `src/env.ts` — typed Cloudflare Worker `Env` bindings (`HYPERDRIVE`, `DATABASE_URL`, `ASSETS`, `RP_ID`, `RP_NAME`, `EXPECTED_ORIGIN`, `APP_ENV`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ALLOWED_USER_ID`, `TELEGRAM_WEBHOOK_SECRET`, `GMAIL_WEBHOOK_SECRET`, `ENCRYPTION_KEY_V1`, `GEMINI_API_KEY`).
- `src/db/schema.ts` — Drizzle `pg-core` schema: `sync_meta` (`id=1`, `last_seq`), `applied_ops` (`op_id PK`), `sync_changes` (`seq PK`, `entity_type`, `entity_id`, `op`, `payload`, `created_at`), `items`, `projects`, `notes`, `captures`, `attachments`, `ai_proposals`, `devices`, `passkeys`, `sessions` (SHA-256 `token_hash`), `recovery_codes` (SHA-256 `code_hash`, `used_at`), `oauth_tokens` (`key_version`, `iv`, `ciphertext`, `auth_tag`, `AAD='oauth_token:<provider>'`), `telegram_updates` (`update_id PK`), `gmail_imports` (`message_id PK`).
- `src/db/client.ts` — per-request `pg.Client` wrapper (Hyperdrive binding first, fallback `DATABASE_URL`; **never** create a global `Pool` across Worker invocations; always `client.end()` in `finally`).
- `src/sync/store.ts` — clean `SyncStore` interface.
- `src/sync/memory-store.ts` — in-memory `SyncStore` satisfying `src/sync/engine.test.ts`.
- `src/sync/postgres-store.ts` — Postgres transactional `SyncStore` using `BEGIN` → `SELECT last_seq FROM sync_meta WHERE id = 1 FOR UPDATE` → `applied_ops` dedup → conditional `UPDATE ... WHERE id = $1 AND version = $2` → append `sync_changes` → `COMMIT`.
- `src/sync/engine.ts` — `pushOps(store, req)` and `pullChanges(store, sinceSeq, limit, highWater?)` + `resolveConflict(...)` + `getSnapshot(store)`. Enforce:
  - Duplicate `opId` → `status: 'duplicate'`, zero `seq` bump.
  - Stale `baseVersion` → preserve server row + create `items` row with `kind: 'conflict_review'`, `reason: 'version_mismatch'`, storing BOTH `serverSnapshot` and `localPatch`.
  - Editing a `deletedAt != null` row → create `conflict_review` card with `reason: 'edit_vs_delete'`.
  - `sinceSeq < gcWatermark` → throw `FULL_RESYNC_REQUIRED` (mapped to HTTP `410 Gone`).
- `src/auth/crypto.ts` — Web Crypto SHA-256 hashing, constant-time compare, 128-bit recovery code generator, AES-256-GCM `{ keyVersion, iv, ct, tag }` with `AAD`. **ZERO Argon2id / scrypt / PBKDF2 in Worker!**
- `src/auth/routes.ts` — `@simplewebauthn/server` registration (auto-closes permanently once ≥1 passkey exists unless valid recovery code used!) + login + opaque `HttpOnly; Secure; SameSite=Lax` persistent session cookie + `/api/auth/logout` + `/api/auth/recover` + `/api/auth/me` (never clear client outbox on 401!).
- `src/webhooks/telegram.ts` — verifies `X-Telegram-Bot-Api-Secret-Token` (constant-time) + `TELEGRAM_ALLOWED_USER_ID` + `telegram_updates` dedup + never logs/returns bot token URL + ACKs `<2s`.
- `src/webhooks/gmail.ts` — verifies 256-bit `Authorization: Bearer` header + `gmail_imports` `message_id` dedup + strips unsafe HTML.
- `src/ai/routes.ts` — strictly **opt-in per item**! `/api/ai/preview` returns exact outbound payload preview without calling any external LLM. `/api/ai/propose` only runs when `userConfirmedExternalSend: true` (calls Gemini Flash free endpoint if `GEMINI_API_KEY` set, validates strict `ProposalPlanSchema` — `attendees: z.array(z.never()).max(0)`). `/api/ai/proposals/:id/execute` executes in 1 TX with `undoSnapshotJson`. `/api/ai/proposals/:id/undo` rolls back cleanly.
- `src/index.ts` — Hono app wiring security headers (`CSP: default-src 'self'; img-src 'self' data: blob:; connect-src 'self' https://www.googleapis.com https://tjstats.vercel.app;`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`), `/api/health` (does NOT query Neon so DB stays suspended!), `/api/sync/*`, `/api/auth/*`, `/api/webhooks/*`, `/api/ai/*`, and Worker Static Assets fallback.

### 2. `apps/web/` (React 19 + Vite + Tailwind v4 + Dexie + PWA)
- `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`:
  - Include `<script defer src="https://tjstats.vercel.app/sdk.js" data-site="triage"></script>` (zero `/stats` pages!).
  - Self-host `@fontsource/ibm-plex-sans` and `@fontsource/ibm-plex-mono`.
  - Use **`lucide-react`** (1.5px stroke, zero emoji!) and **`motion/react`** (NEVER `framer-motion`; GPU `transform`/`opacity` only; respect `prefers-reduced-motion`; 120–180ms micro-transitions).
- `public/manifest.webmanifest` — installable standalone PWA + **`share_target`** `POST /share-target` (`multipart/form-data`) listing **BOTH MIME types AND file extensions** (`.pdf`, `.jpg`, `.jpeg`, `.png`, `.webp`, `.txt`) so Android Chrome never throws `TypeError: Failed to fetch`!
- `public/sw.js` — offline app-shell cache + intercepts `POST /share-target` inside `event.waitUntil()`, saves UUID-keyed capture payload into IndexedDB `share_queue` (`durability: 'strict'`) **before** returning `Response.redirect('/?inbox=shared&id=<uuid>', 303)`!
- `src/db/dexie.ts` — Dexie v4 DB with **`durability: 'strict'`** on `outbox` and `drafts` only, calls `navigator.storage.persist()`, tracks `lastSeq` + `"N unsynced"` counter, **freezes in-flight ops**, overlays pending outbox over delta pulls so unsent local edits are NEVER overwritten, and never wipes outbox on 401/logout/SW update!
- `src/lib/drive.ts` — Direct browser Google Drive `drive.file` upload & download (`files.get?alt=media` with **in-memory `Authorization: Bearer` header ONLY** — never `?access_token=` or `localStorage`), returns Blob URL for native Chromium/Android PDF viewer. Also handles optional Cache API cap (`<=50 MB`).
- `src/styles/theme.css` — Exact **Champagne Gold Obsidian Glass** zero-blur CSS baseline (`body::before` champagne silk radial gradient + orbital rim SVG arcs + `rgb(16 17 22 / 0.72)` static glass chrome + `1px` champagne hairline borders + `inset 0 1px 0` specular top catch-light) + `Paper` daylight toggle. **Zero per-row `backdrop-filter`!**
- `src/App.tsx` + crisp modular components (`Sidebar`, `Header`, `TimelineView`, `AttentionView`, `ConflictCard`, `NotesPdfView`, `ProjectsView`, `InspectorPane`, `AiConsoleModal`, `CaptureSheet`, `MobileAgenda`, `AuthGate`, `SettingsDrawer`):
  - Default **local demo/seed mode** when API isn't configured yet (so Tanmay can immediately preview & interact with every screen, edit offline, simulate conflicts, export JSON, and open AI preview modal even before hooking Neon!).
  - Full real CRUD wired through Dexie outbox (`create/edit/delete` items, notes, projects, captures, Timeline date shifts, Conflict Review 1-click `Keep Server` vs `Apply Mine` vs `Keep Both`).
  - Dedicated **390px Mobile Agenda** (Things 3 / Capacities 7-day strip + `Today` / `Inbox` / `+` / `Notes` / `More` bottom tab bar).
  - Pre-seeded with realistic MAIT Sem 3/4 + Tanmay repos (`CampusIQ`, `BrineLock`, `Aegis_Command`, `EquiWatch`, `Topos_AI`, `KoshPramaan`, `TJStats`, `CalcMethods`, `Portfolio`) clearly tagged as sample data with a 1-click "Clear sample data" button in Settings.
  - Strictly **sentence case**, `tabular-nums`, 4px/8pt grid, `>=4.5:1` contrast, zero emojis, zero purple/blue, zero Heptabase cramped whiteboard stages, zero Sunsama dull plum-grey!

### 3. `scripts/export-obsidian.mjs` & `scripts/apps-script-gmail.gs` & `scripts/backup-neon.sh`
- `scripts/export-obsidian.mjs` — zero-dep Node ES module exporting `exportNotesToVault(vaultRoot, notes)` + CLI entry (`--vault ~/Documents/ObsidianVault --input export.json`). Temp files inside `Triage/.tmp/` (same mount — no `EXDEV`!), LF-normalized `triage_hash` in YAML frontmatter, writes `.conflict.md` instead of clobbering manual edits, sanitizes filenames/traversal, strips remote Markdown tracking images, fences untrusted text against Dataview/Templater! Must pass `scripts/export-obsidian.test.mjs`!
- `scripts/apps-script-gmail.gs` — copy-paste 5-minute Gmail `label:Triage` poller sending `Authorization: Bearer <SECRET>` (256-bit secret) + marks thread imported ONLY on HTTP 200!
- `scripts/backup-neon.sh` — `set -euo pipefail` script running `pg_dump | gzip | age -e` (matching PG major version note + read-only DB role reminder + offline USB copy prompt).
- `.github/workflows/ci.yml` — lightweight GitHub Actions workflow running `typecheck`, `test`, and `vite build`.
- `README.md` — crisp setup guide (GCP `Personal` mode creation, Hyperdrive + Neon setup, `wrangler secret put` list, Thorium/Chrome passkey test steps, `backup-neon.sh`, Obsidian cron timer).

## Output Format (CRITICAL)
1. Generate EVERY file cleanly with zero placeholders, zero `TODO` stubs for core `v1a` logic, and consistent imports matching `verbatimModuleSyntax: true` + `noUncheckedIndexedAccess: true`.
2. **Use your Python code interpreter / sandbox** to write all files cleanly, validate every JSON/TS/MJS file (syntax sanity check, import resolution check, zero `.env` or secret leaks, zero `framer-motion` imports, zero emoji icons, zero `dangerouslySetInnerHTML`), **and package the entire monorepo into a single downloadable file: `triage-v1a-mvp.zip`**.
3. **Visual QA:** Also render a concise HTML visual check / summary (or verify desktop 1440px & mobile 390px layout geometry + contrast ratios programmatically in Python/Playwright if available) and include a short **Verification & Visual QA Report** at the end listing: (a) files created, (b) checks passed, (c) any manual edits/fixes left for local `bun install && bun test`.
