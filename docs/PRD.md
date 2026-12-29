# Triage — Final Reconciled PRD & Architecture (`v1.0` — Post-Critique)

> **Status:** Locked post-critique baseline ready for **Phase 0 weekend verification spike** before writing `v1a` code. **Zero application code written.**
> **Owner:** Tanmay Jain — 2nd-year B.Tech CSE, MAIT (GGSIPU, Delhi). Strictly single-user forever.
> **Hardware:** Intel Core i3-3217U (**no AES-NI**), ~3.8 GB RAM, spinning HDD.
> **Budget:** **$0/mo recurring, zero credit card required.**

---

## 1. Critique Loop Audit Trail (3 Independent Principal Reviews)

| Round | Model | Conversation Link | Biggest Catch Kept |
|---|---|---|---|
| **Round 1** | Gemini (`Neon · High`) | [Gemini chat](https://gemini.google.com/app/23db52e60387d17b) · [notes](file:///home/tanmay/.gemini/antigravity/brain/0eb81252-d217-4c99-b7f2-e31c0d6dcf09/critique_round1_gemini.md) | `opfs-sahpool` multi-tab lock bug, dual-boot 5.5 hr IST clock skew vs HLC, `BIGSERIAL` gap bug, Argon2id vs 10 ms Worker CPU, `EXDEV` Obsidian rename, `telegram_update_id` dedup, HDD freeze log thrash |
| **Round 2** | Claude (`Sonnet 5.6 High`) | [Claude chat](https://claude.ai/chat/b08c5971-bd45-3a02-a1ae-3964ea7dde490d) · [notes](file:///home/tanmay/.gemini/antigravity/brain/0eb81252-d217-4c99-b7f2-e31c0d6dcf09/critique_round2_claude.md) | Free Gemini trains/human-reviews prompts (opt-in privacy!), Chrome IDB default `durability: 'relaxed'`, **R2 requires a card**, **Linux WebKitGTK has NO WebAuthn**, zero-blur Champagne Gold glass CSS, Dataview/Templater export fencing |
| **Round 3** | ChatGPT (`Think`) | [ChatGPT chat](https://chatgpt.com/c/6b3286c8-0870-83ec-87b8-21087dc8ab24) · [notes](file:///home/tanmay/.gemini/antigravity/brain/0eb81252-d217-4c99-b7f2-e31c0d6dcf09/critique_round3_chatgpt.md) | Confirmed Google OAuth **`Personal` mode**, direct Drive `files.get?alt=media` CORS works (no proxy/pdf.js in `v1a`!), rejected full-snapshot pulls (Neon 5 GB egress!), Hyperdrive + per-request `pg.Client`, `Apps Script` 5-min poller w/ `Authorization` header, plaintext vs E2EE boundary decision |

---

## 2. Locked Final Architecture (`v1.0`)

| # | Layer | Final Locked Choice | Why It Beat `v0.1` |
|---|---|---|---|
| 1 | **Client Shell** | Installable **Chromium/Chrome PWA** (`--app=` window on Linux; Chrome on Android). **NO Tauri v2.** | WebKitGTK lacks WebAuthn on Linux + adds 180–320 MB dual-browser RSS + HDD cold reads. PWA shares existing browser engine. |
| 2 | **Local Store** | **Dexie.js (IndexedDB)** with **`durability: 'strict'`** on outbox & drafts only + `navigator.storage.persist()` + `"N unsynced"` badge. | Multi-tab native, zero ~1 MB WASM compile, prevents power-cut loss from Chrome's `relaxed` IDB default without thrashing HDD. |
| 3 | **Sync Writes** | Client outbox `{op_id, entity_id, base_version, patch}` (frozen when in-flight) → server `applied_ops(op_id)` idempotency + atomic `UPDATE ... WHERE id=$1 AND version=$2`. Zero rows → Inbox `conflict_review` card (never silent LWW!). | Full offline **editing** on PC & Phone, zero HLC dual-boot clock skew, zero advisory-lock magic ints. |
| 4 | **Sync Reads** | Single-row **`sync_meta`** locked via `SELECT last_seq FROM sync_meta WHERE id=1 FOR UPDATE` → append-only **`sync_changes.seq`** → paginated delta pull `WHERE seq > $last AND seq <= $high_water`. `410 Gone` forces fresh snapshot only when cursor lags 90-day GC watermark. | Fixes `BIGSERIAL` commit-order gap bug **and** protects Neon Free 5 GB/mo egress (vs full snapshots). |
| 5 | **Backend Host** | **Hono + Cloudflare Workers Free + Worker Static Assets** (`100k req/day`, `10 ms` CPU, I/O wait free, `$0`, no card). | Single deploy for API + SPA fallback; avoids Vercel 4.5 MB limit and Render Free 50s sleep. |
| 6 | **Database** | **Neon Free Postgres** (non-expiring, 100 CU-hrs/mo, 5 GB egress, cap `0.25 CU`, 5m idle suspend) via **Cloudflare Hyperdrive + per-request `pg.Client`** (`nodejs_compat`, never global `Pool`). Drizzle ORM. | Clean interactive transactions within Workers; zero uptime pings on DB so scale-to-zero works. |
| 7 | **Auth** | **WebAuthn Passkeys** (Chrome stable Linux Google Password Manager + Android) + opaque hashed `HttpOnly; Secure; SameSite=Lax` persistent session cookie + **8 × 128-bit SHA-256 recovery codes** + close registration after user #1. Zero Argon2id/scrypt/PBKDF2 in Worker! | Zero Worker CPU DoS, no password to phish, fresh assertion required for recovery/export. (`Shared/College PC` `:memory:` mode **CUT** — use phone on campus.) |
| 8 | **Google Files & Mail** | Fresh GCP project in **`Personal` OAuth mode** (one-time choice at creation!). **`drive.file` scope**: browser fetches `files.get?alt=media` with **in-memory `Authorization: Bearer`** → `Blob` → native Chromium/Android PDF viewer (NO CF Range proxy, NO `pdf.js` in `v1a`!). **Gmail**: optional 5-min **Google Apps Script** polling `label:Triage` pushing w/ 256-bit `Authorization: Bearer` header (zero Gmail token on Worker!). | Stays 100% card-free (unlike R2), avoids 7-day Testing token death, avoids CASA wall, keeps PDF viewing fast & tiny. |
| 9 | **Capture** | Android PWA **Web Share Target** (`accept` lists both MIME + extension; `await` IDB write inside `event.waitUntil()` before `303` redirect; foreground flush on mount/`online`/`visibilitychange`) + paste box + **Telegram Bot webhook** (`X-Telegram-Bot-Api-Secret-Token`, allowlist ID, `UNIQUE telegram_update_id`, server-side file download — never log bot token URL). | 100% ban-safe (zero unofficial WhatsApp/Discord clients), survives Android Doze without relying on Background Sync API. |
| 10 | **AI & Privacy** | **Opt-in per item ONLY (never auto-run!) with exact payload preview.** Free hosted LLMs (Gemini/Groq/OpenRouter `:free`) allowed **only for public university notices or explicitly redacted text** — NEVER raw private contacts/emails/chats! Zod `Propose -> Approve -> Execute` union (`attendees: z.array(z.never()).max(0)`, no deletes/shell/URLs), strict CSP `img-src 'self' data: blob:`. | Protects third-party contacts from unpaid Gemini training/human review and blocks Markdown image/calendar exfiltration. |
| 11 | **Notes & Backups** | Neon SoT + **30-line local `systemd --user` / manual Node-Python exporter** writing into `~/Documents/ObsidianVault/Triage/` (temp files in `Triage/.tmp/` — no `EXDEV`!, LF-normalized `triage_hash`, `.conflict.md` on manual edit, sanitized filenames, fenced text against Dataview/Templater). **Backups**: local Linux **`pg_dump \| gzip \| age -e`** (`set -o pipefail`, read-only DB role) → local + offline USB + optional encrypted Drive copy. Monthly restore test! | Neon Free restore window is only **6 hours**; real backup must live outside Neon & outside GitHub Actions expiring artifacts. |
| 12 | **Desktop Low-RAM** | Chrome/Chromium PWA + modest **LZ4 `zram`** (measured). Optional later 40-line read-only Bash RAM notifier reading `/proc/pressure/memory` & `free` (NO Tauri, NO process auto-killing, NO bundled `earlyoom`, NO HDD writes at `<550 MB`). | Never exacerbates swap thrashing on i3-3217U / HDD. |

---

## 3. Data Confidentiality Boundary (Explicit Sign-Off Required Before Real Data)

> [!IMPORTANT]
> **Locked Decision (2026-12-28): Plaintext Server-Side Sync (Honest Single-User Model)**
> - Approved by Tanmay for `v1a` MVP speed and recoverability. Cloudflare Workers & Neon technically see synced JSON in plaintext (protected in transit by TLS and at rest by provider encryption, with zero body logging, owner-only WebAuthn auth, and `age`-encrypted offline backups). **Never label Triage "E2EE" unless client-side vault encryption is implemented and tested later.**
> - AI remains **opt-in per item with exact outbound payload preview** (never silently send raw third-party emails/contacts to unpaid/training LLMs; daily mail digest stays deferred to post-MVP behind explicit opt-in or zero-retention key).

---

## 4. Visual Design Brief (Locked — Champagne Gold Smoked Glass)

Approved prototype: **[triage_demo.html](file:///home/tanmay/.gemini/antigravity/brain/0eb81252-d217-4c99-b7f2-e31c0d6dcf09/triage_demo.html)** · Reference gallery: **[crm_design_lookbook.md](file:///home/tanmay/.gemini/antigravity/brain/0eb81252-d217-4c99-b7f2-e31c0d6dcf09/crm_design_lookbook.md)**.

- **Visual DNA:** **Mesh (`me.sh`)** obsidian 3-pane feed + translucent right **Inspector** + **Monica** `Attention` tab + **Attio** step-by-step AI tool-call execution console + **Amie** floating bottom prompt bar + **Dex / Things 3** `Paper` light mode & `390px` mobile agenda.
- **Explicit Rejections:** Zero purple/blue gradients, zero emoji icons (`lucide-react` 1.5px stroke only), zero card-soup, **NO Sunsama dull muddy plum-grey**, **NO Heptabase cramped whiteboard stages** for Notes (use calm ~68ch Markdown + crisp split PDF/document view).
- **Zero-Blur Glass Production Baseline (i3-3217U / Intel HD 4000 Safe!):**
  ```css
  body::before {
    content: ""; position: fixed; inset: 0; z-index: -1;
    background:
      radial-gradient(ellipse 56% 68% at 92% 46%, rgba(226, 178, 102, 0.28), transparent 72%),
      radial-gradient(ellipse 46% 52% at 14% 12%, rgba(196, 152, 92, 0.12), transparent 68%),
      #060608;
  }
  .glass-chrome {
    background: rgb(16 17 22 / 0.72);
    border: 1px solid rgb(230 194 128 / 0.22);
    box-shadow: inset 0 1px 0 rgb(255 235 190 / 0.10);
  }
  /* Optional progressive enhancement on ONE header/console layer only:
     @supports (backdrop-filter: blur(16px)) { ... } — 0 per-row blur! */
  ```
- **Tokens:** Dark Accent `#E6C280` (`#F0D49E` text, `#0C0A06` button ink; `>=11:1` contrast) | Light `Paper` Accent `#875E1A` (`#734E12` text, `#FFFFFF` ink; `>=5.8:1` contrast). Fonts: self-hosted **`IBM Plex Sans`** + **`IBM Plex Mono`** (`@fontsource`, `tabular-nums`, sentence case, weights 400–500).
- **Motion:** `motion/react` GPU `transform`/`opacity` only (`120–180ms cubic-bezier(0.22, 1, 0.36, 1)`), respecting `prefers-reduced-motion`; high-freq toggles = `0ms`.
- **Mandatory Telemetry:** `<script defer src="https://tjstats.vercel.app/sdk.js" data-site="triage"></script>` (zero isolated `/stats` pages!).
- **Strict CSP:** `default-src 'self'; img-src 'self' data: blob:; connect-src 'self' https://www.googleapis.com https://tjstats.vercel.app;` (plus explicit AI origin only if enabled later — blocks remote Markdown image exfiltration!).

---

## 5. Minimal Core Schema (`v1a` Drizzle / Neon Postgres)

```sql
CREATE TABLE sync_meta (id SMALLINT PRIMARY KEY CHECK (id = 1), last_seq BIGINT NOT NULL DEFAULT 0);
CREATE TABLE applied_ops (op_id UUID PRIMARY KEY, entity_id UUID NOT NULL, result TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE sync_changes (
  seq BIGINT PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('item','project','note','capture','attachment')),
  entity_id UUID NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('upsert','delete')),
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_sync_changes_seq ON sync_changes (seq);

-- Core domain tables: items, projects, notes, captures, attachments, ai_proposals
-- Every mutable domain row carries: id (UUIDv7), version (INT NOT NULL DEFAULT 1), updated_at, deleted_at
-- Server auth tables (never synced): passkeys, sessions (token_hash SHA-256), recovery_codes (code_hash SHA-256, used_at), oauth_tokens (key_version, iv, ct, tag, AAD='oauth_token:<provider>')
-- Webhook dedup: telegram_updates (update_id BIGINT PRIMARY KEY), gmail_imports (message_id TEXT PRIMARY KEY)
```

---

## 6. Phase 0 — Mandatory Weekend Spike Checklist (Before Coding `v1a`!)

**Do NOT start `v1a` feature work until all 8 pass:**
1. **Fresh GCP Project in `Personal` Mode:** Confirm `Personal` user type appears at creation, authorize `jainptanmay@gmail.com`, verify refresh token survives past **day 7**, inspect exact `drive.file` scopes.
2. **Direct Drive PDF Fetch (CORS):** Browser `fetch("https://www.googleapis.com/drive/v3/files/{id}?alt=media", { headers: { Authorization: "Bearer ..." } })` → `Blob` → native PDF viewer renders cleanly (and test Google Doc export endpoint separately).
3. **Linux + Android Passkeys:** Enroll & sign in on **Chrome stable Linux** (and check Thorium/Chromium separately!) + **Android Chrome**; verify persistent session + recovery code flow. Feature-detect PRF (failure is OK!).
4. **Worker CPU + Hyperdrive + Neon `pg.Client`:** Deploy minimal Hono Worker on CF Free; verify `nodejs_compat`, `SELECT ... FOR UPDATE`, WebAuthn verification, Zod validation CPU stays well `<10 ms`. Measure Neon wake latency.
5. **Sync Correctness Test Harness:** Automated Vitest simulation covering: 2 offline devices, duplicate `op_id` retry, stale `base_version` conflict card, delete-vs-edit tombstone, paginated `seq <= high_water`, `410 Gone` resync, and proof why plain `BIGSERIAL` drops rows.
6. **Android WhatsApp Share Sheet Reality:** Test sharing a plain text message, image, and PDF from WhatsApp + IG + LinkedIn on Tanmay's phone → confirm `POST /share-target` + `event.waitUntil()` persists into strict IDB before `303`.
7. **Apps Script Gmail Poller (`label:Triage`):** Poll every 5 min, POST w/ 256-bit `Authorization: Bearer` header, verify timeout/retry dedup and marking imported only after HTTP 200.
8. **Backup Restore Drill:** Run local `pg_dump | gzip | age -e` (with `set -o pipefail`), restore into a **clean test Neon branch**, verify rows match. Benchmark scrolling & RAM of Champagne Gold CSS (zero-blur vs 1 header blur) on `i3-3217U`.

---

## 7. Phased Build Roadmap

- **`Phase 0` (1 Weekend):** Run all 8 spikes above. Record go/no-go + Plaintext vs E2EE sign-off.
- **`v1a — Phase 1: Durable Core` (Week 1–2):** Monorepo (`apps/web`, `apps/api`, `packages/shared`), WebAuthn Passkeys + recovery codes, Neon + Hyperdrive + `sync_meta`/`sync_changes`/`applied_ops`, Dexie `durability: 'strict'` outbox, `Timeline` + `Attention` + `Notes` + `Projects` + Conflict Review card + local encrypted `pg_dump` backup & restore test.
  - *Exit test:* Edit the same note offline on PC & Phone, close tab abruptly after saving, reconnect → **zero lost edits, both versions preserved cleanly in Conflict Review.**
- **`v1a — Phase 2: Ban-Safe Capture` (Week 3):** Android PWA Web Share Target (MIME + extension + `event.waitUntil()`), paste box, Telegram Bot webhook (`update_id` dedup), Gmail `label:Triage` Apps Script poller.
- **`v1a — Phase 3: Files & Obsidian` (Week 4):** Direct Google Drive `drive.file` upload/PDF fetch (native viewer + lightweight Cache API cap ≤50 MB), 30-line local Obsidian 1-way exporter (`Triage/.tmp/` + `triage_hash` + `.conflict.md` + Dataview fence).
- **`v1a — Phase 4: Opt-In AI Console` (Week 5):** Attio-style ProposalPlan Zod console — **strictly opt-in per item with full outbound payload preview** (public circulars / redacted text only!), single-TX execute + Undo snapshot.
- **`v1b` (Post-Daily-Driver Polish):**
  - Connectors (batch-polled to stay `<60 CU-hrs/mo` on Neon Free): Google Calendar 2-way (`calendar.events`), GitHub, Vercel, YouTube RSS. *(Updated 2026-12-29: **`CampusIQ` dropped** due to Render free-tier exhaustion; external **`TJStats`** removed from Triage in favor of first-party **`Projects → Analytics`** hub replacing TJStats in Sprint 4!)*
  - **`Academics` History & Document Vault (Planned — Sprint 4+ after real documents gathered):**
    - **Results:** Complete academic history from Nursery → School → College (semesters, marksheets, SGPA/CGPA trends).
    - **Certificates & Personal Docs:** Unified searchable vault for certificates, awards, and essential documents stored on Google Drive (`drive.file`), indexed in Triage for instant phone/laptop lookup.
  - Optional 40-line read-only Bash RAM notifier (no Tauri, no auto-killing).
  - **Canvas Studio (Mandatory Before Finalizing v1 — Deferred From Current Deploy):**
    - Replace plain-text-only note taking with an integrated freeform **draw + paint + write + chart** studio (explicitly richer than stock Excalidraw's sketchy wireframe feel):
      - Freehand pen, brush, highlighter, eraser, color/stroke presets, smooth strokes, and basic layers/fill feel.
      - Rich inline text blocks & sticky notes directly on canvas, linked back to Triage items/notes.
      - Diagrams & charting tools: crisp shapes, smart snap/connectors, flowcharts, mind maps, and structured data charts/tables (e.g., ECharts/Recharts/SVG or Mermaid block embeds).
      - Image & PDF page drop/annotation directly onto canvas.
      - Export to PNG/SVG + JSON scene persistence in Neon/Dexie (and Drive for heavy raster/PDF backgrounds) — strictly lazy-loaded as its own code-split chunk so `i3-3217U` / 4 GB RAM stays fast when not drawing.
      - Engine spike required before coding: benchmark `tldraw` (check commercial/personal license terms), `Excalidraw` + custom charting/paint layer, vs `Konva`/Canvas2D + `perfect-freehand` + chart blocks.
  - Student modules rolled out incrementally (flag-gated):
    - *Wave 1:* Circular-to-Action Auto-Diff + Voice Dump, Timetable + 75% Attendance, Bunk Budget Simulator, Exam Mode, Follow-Up Radar.
    - *Wave 2:* Low-RAM Focus Mode, Weekly Sunday Review, Project Mastery / Interview Defense (`code-mentor`), Submission Readiness Pack.

---

## 8. Boundaries & Non-Negotiables
- **Always:** `durability: 'strict'` on outbox/drafts; `SELECT ... FOR UPDATE` on `sync_meta` for every write tx; explicit user preview before sending any item to an external LLM; keep strictly 1 browser tab during testing; include `TJStats` SDK; verify `visual-qa` at `390 / 820 / 1440px`.
- **Never:** Claim E2EE unless implemented end-to-end; send private third-party CRM messages to unpaid/training LLMs; use `?access_token=` in Drive URLs; bundle unofficial WhatsApp/Discord clients; write to Obsidian outside `~/Documents/ObsidianVault/Triage/`; compile Tauri/Rust locally on `i3-3217U`.
