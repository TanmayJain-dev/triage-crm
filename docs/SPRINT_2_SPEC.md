# Triage — Sprint 2 Spec (Anti-Slop Redesign + `tldraw` Canvas Studio + Full CRUD + AI Model Fix)

> **Repo:** `TanmayJain-dev/triage-crm` (private, `main` @ `d50a65f`)  
> **Live Prod:** `https://triage-crm.tanmayjain.workers.dev` (Cloudflare Workers Free + Neon Postgres 16 `ap-southeast-1`, `0.25 CU`, all 16 tables live)  
> **Hardware Budget:** Intel Core i3-3217U (no AES-NI), ~3.8 GB RAM, spinning HDD. Zero per-row `backdrop-filter`, lazy-loaded heavy tabs.  
> **Workflow:** **Gemini Web (TASK mode)** reads this repo & outputs changes / downloadable archive → **Antigravity** ingests, tests, runs live Visual QA at `390 / 820 / 1366 / 1440px`, and deploys → **ChatGPT (GitHub-connected)** runs a **strictly read-only audit**.

---

## 0. Hard Constraints (Do NOT Break)
1. **Zero breaking Postgres migrations** against live `triage-crm` DB (`apps/api/src/db/migrations/0001_initial.sql`). Keep all 16 tables unchanged.
2. **Keep existing auth & sync intact:** `POST /api/auth/login/password` (`OWNER_PASSWORD`), optional WebAuthn passkeys (`BOOTSTRAP_SECRET`), 30-day `HttpOnly; Secure; SameSite=Lax` cookie, `mode: 'checking'` gate, Dexie v4 `durability: 'strict'` outbox, `sync_meta FOR UPDATE`, `conflict_review` cards, and `TJStats` SDK (`<script defer src="https://tjstats.vercel.app/sdk.js" data-site="triage"></script>`).
3. **Strict CSP & privacy:** No external CDNs, no remote tracking images, no automatic AI calls (`Propose -> Approve -> Execute` with exact outbound payload preview remains mandatory), `motion/react` ONLY (never `framer-motion` imports), `lucide-react` 1.5px stroke ONLY (zero emoji icons).
4. **`tldraw` license compliance:** Keep the required `"made with tldraw"` Hobby watermark untouched (never hide/override via CSS). Wire `licenseKey={import.meta.env.VITE_TLDRAW_LICENSE_KEY || undefined}` so Tanmay can add a free non-commercial Hobby license key from `tldraw.dev` for `triage-crm.tanmayjain.workers.dev`.

---

## 1. Why `v1a` Felt Like AI Slop (Exact Audit to Eliminate)
Every item below **MUST** be removed:
- **Fake decorative background SVGs** (orbital rim arcs & glowing radial gold gradients baked *inside* the working app shell — real Mesh only puts rings on its marketing hero!).
- **Gold/amber everywhere** (gold glows, gold filled buttons, gold selected row halos, gold icon badges, `Sparkles` icon spam).
- **Box-in-box-in-box nesting** (bordered Search, bordered Timeline pill, bordered Synced, bordered Attention, bordered AI button, bordered `<textarea>`, bordered `<select>`, bordered `Mark completed`, bordered bottom bar).
- **Locked 3-pane truncation** on `1366×768` / `1440×900` laptops (permanent 300px right inspector squeezes `<main>` and truncates almost every title!).
- **Permanent floating bottom `"Drop notice text..."` pill bar** covering rows on every tab.
- **Cramped `Notes & PDF`** (thick horizontal scrollbar under note tabs, giant rounded white fake-PDF card beside a bordered `<textarea>`).
- **Hardcoded timeline dates** (`Dec 24 – Jan 8` static window).
- **Empty live DB dead-end** (no `+ New project`, no quick inline add, no `Sign out` button, no starter import on live empty Neon).

---

## 2. Un-Slopped Real-Product Design System
Reference real shipped apps already captured in the lookbook:
- **Mesh (`me.sh`) — Dark shell & feed:** True neutral charcoal `#0D0E10` canvas, `#111215` sidebar, hairline horizontal row dividers (`1px solid rgba(255,255,255,0.06)`), borderless nav items with quiet active fill (`rgba(255,255,255,0.07)`), crisp single-line feed rows grouped under quiet `11px` uppercase headings (`OVERDUE`, `TODAY`, `UPCOMING`) with right-aligned timestamps.
- **Monica — Primary action & tabs:** ONE pure monochrome primary button (`#F4F4F2` bg / `#0D0E10` ink in Dark; `#141413` bg / `#FFFFFF` ink in Paper). Zero rainbow/gold-filled CTAs. Borderless underline or subtle segmented view switchers.
- **folk — Slide-over Inspector:** Right inspector is **CLOSED by default on `< 1280px` and collapsible (`I` / `Escape` / click row)** into a clean slide-over drawer (`360–400px`) with **underline tabs (`Details | Notes | Sync`)** so the main workspace spans `1,100+ px` with zero truncated titles.
- **Things 3 — `Paper` light theme & Mobile:** Clean warm paper `#FAFAFA` / `#FFFFFF` surface, borderless task checklists, generous vertical rhythm, ultra-clean **`390×844` mobile agenda** (`Today`, `This evening`, circular `+` button, **all 4 bottom nav tabs actually switch views**).
- **Craft — Notes sheet:** Centered borderless writing surface (`max-width: 68ch`), inline document title, subtle formatting/folder header, optional slide-out PDF pane, slim/hidden scrollbars.

### Color & Type Budget (95% Monochrome Neutral)
- **Dark (`default`):** bg `#0D0E10`, sidebar `#111215`, hover `rgba(255,255,255,0.04)`, active `rgba(255,255,255,0.07)`, hairline `rgba(255,255,255,0.07)`, ink `#F2F2EF` / `#A1A19A` / `#6E6E68`.
- **Light (`Paper`):** bg `#FAF9F7`, sidebar `#F3F2EE`, hover `rgba(0,0,0,0.035)`, active `rgba(0,0,0,0.06)`, hairline `rgba(0,0,0,0.08)`, ink `#181816` / `#5C5C56` / `#85857D`.
- **Surgical Accent (`#D4AF6A` dark / `#8A611C` light):** Used **ONLY** for: (1) Today vertical indicator line, (2) unread `Attention` count dot/number, (3) milestone diamond. Nowhere else!
- **Fonts:** Self-hosted `IBM Plex Sans` (`400`/`500`) for all UI/prose; `IBM Plex Mono` (`400`, `tabular-nums`) **strictly** for `seq`, subject codes, timestamps, and metadata. Zero decorative SVG backgrounds, zero per-row `backdrop-filter`.

---

## 3. Views & Features to Deliver

### A. App Shell & Global `Ctrl+K` Command Palette (`apps/web/src/components/`)
- Left sidebar (`220px`, collapsible on desktop, drawer on tablet): `Triage` wordmark + sync status dot, `Search / Commands (Ctrl K)`, primary nav (`Today`, `Roadmap`, `Attention`, `Notes`, `Canvas`, `Projects`), Buckets (`All`, `Academics`, `Engineering`, `Career`, `Notices`), footer (`Paper`/`Dark` toggle, `Settings`).
- **Delete permanent floating bottom prompt bar.** Move AI proposal trigger, global search across Items/Notes/Projects/Canvases, view jumping, and quick capture inside a fast Raycast-style **`Ctrl+K` Command Palette** (`AiConsoleModal` launches directly from it or from an item's inspector).
- Slim custom scrollbars (`.subtle-scroll`) everywhere including horizontal tab strips.

### B. `Today` Feed (New Default Landing View — replaces hardcoded Timeline landing)
- Dynamic chronological groups computed from **real `new Date()`** (`OVERDUE`, `TODAY`, `THIS WEEK`, `LATER`, `DONE` collapsible).
- Inline quick-add row at the top (`+ Add task, deadline, or notice…` — Enter creates immediately into strict Dexie outbox).
- Zero-border rows with completion checkbox (`0ms`), title (no truncation at `1366px`!), quiet bucket dot, inline due date, click opens slide-over Inspector drawer.

### C. `Roadmap` (`Timeline | Kanban | Table` segmented switcher)
- **Timeline:** Real dynamic window centered on **`today`** with `← Prev`, `Today`, `Next →`, and `2W / 1M` zoom buttons (NEVER hardcoded `Dec 24 – Jan 8`). Drag/shift due dates ±1 day or ±1 week.
- **Kanban:** Clean monochrome stage columns (`Inbox`, `Todo`, `In Progress`, `Waiting`, `Done`) with drag-or-quick-move status updates.
- **Table:** Twenty-style dense hairline table with search, bucket filter, sort (`Due`, `Priority`, `Updated`), and inline status toggle.

### D. `Attention` (Inbox + Sync Conflicts + Paste Capture)
- Shows `conflict_review` cards first with side-by-side diff (`Keep server` / `Apply mine` / `Keep both`), followed by `inbox` captures/items + quick paste-to-capture box.

### E. `Notes & PDF` (Craft-inspired borderless editor)
- Slim left note list (`+ New note`, search, folder filter, delete) — **NO thick horizontal tab scrollbar!**
- Borderless centered `~68ch` Markdown writing sheet (auto-save debounced to strict Dexie outbox + `strict` draft recovery).
- Toggleable right **PDF Viewer** slide-over (`Open local PDF` + Drive `drive.file` Blob URL viewer with in-memory Bearer token). Remove the fake rounded white placeholder PDF card; show a clean empty dropzone when no PDF is loaded.

### F. `Canvas Studio` (`tldraw` `^5.x` — Lazy-Loaded Separate Chunk!)
- Install `tldraw` in `apps/web` (verify React 19 + Vite 6 + Tailwind v4 compatibility). Import `tldraw/tldraw.css` inside the lazy-loaded `CanvasStudio.tsx` chunk ONLY so initial bundle pays `0 kB`.
- **Capabilities:**
  - Full freehand pen/draw, highlighter, eraser, crisp geometric shapes, smart arrows/connectors, sticky notes, **native TipTap rich text**, image drop & annotation, PNG/SVG export, undo/redo, dark/light theme synced automatically with Triage's `obsidian`/`paper` mode.
  - **Custom `ShapeUtil`s** (registered cleanly via `shapeUtils`):
    1. **`ChartCardShape`**: Interactive data chart card (bar / line / pie) backed by simple editable JSON or `label,value` CSV rows right on canvas (rendered in crisp pure SVG, zero extra heavy chart lib!).
    2. **`TriageLinkShape`**: Reference card linking to an existing Triage `Item`, `Note`, or `Project` (click navigates back to it!).
    3. **`MermaidBlockShape`** (bonus if lightweight): Editable flowchart/sequence source rendered cleanly as structured boxes or SVG (do NOT bloat bundle with full Mermaid unless lazy-loaded separately!).
- **Persistence (ZERO DB migration required!):**
  - Store serialized `tldraw` scene snapshots inside existing `notes` table rows with **`folder: 'Canvas'`** and `bodyMd` containing JSON `{ "__triageCanvas": 1, "version": 1, "snapshot": ... }` (guard size cleanly, warn above `1.5 MB` recommending external Drive link for giant rasters).
  - Multi-canvas switcher (`+ New canvas`, rename, delete, search) using the existing strict Dexie outbox → syncs across devices automatically through Neon Postgres!
  - **Update `scripts/export-obsidian.mjs` + test:** Skip notes where `folder === 'Canvas'` (or body starts with `{"__triageCanvas":1`) so Obsidian Vault never gets raw JSON dumps!
- **CSP check:** Update `apps/api/src/index.ts` CSP ONLY if strictly needed by `tldraw` (e.g., `font-src 'self' data:` / `worker-src 'self' blob:` — verify zero violations, NO `'unsafe-eval'`, NO remote CDNs!).

### G. `Projects` (Full CRUD + Real Onboarding)
- `+ New project` modal/inline form, edit, delete, domain filter (`All`, `College`, `Engineering`, `Career`), Grid / Table toggle, clickable GitHub/live URLs.
- Clean empty state on fresh live Neon DB with: **`+ Create first project`** AND 1-click **`Load Tanmay's 9 starter repos`** (creates real synced projects through outbox only when clicked — never auto-seeded over live DB!).

### H. `MobileAgenda` (`390×844` — Working All Tabs!)
- Things 3 + Capacities clean mobile layout: `Today` / `This evening`, 7-day interactive day strip, circular floating `+` capture button, **working bottom nav switching between `Today`, `Inbox`, `Notes`, and `More` (`Roadmap`, `Projects`, `Canvas`, `Settings`)**.

### I. `Settings` & `AuthGate`
- Add **`Sign out`** button (`POST /api/auth/logout` → clears cookie, preserves local outbox, returns to `AuthGate`).
- Add Drive Bearer token control, `Sync now` + cursor/outbox inspector, `Load starter repos`, `Export Obsidian JSON`, `Clear sample data` (demo only).
- Polish `AuthGate.tsx` to match the calm monochrome Obsidian aesthetic (readable contrast on disabled button, clean spacing).

---

## 4. Backend Fix & Performance (`apps/api` + `apps/web`)
1. **`apps/api/src/ai/routes.ts` line 77 + `apps/api/src/env.ts`:** `gemini-2.0-flash` was shut down on **June 1, 2026**. Add `GEMINI_MODEL?: string;` to `Env` and use `const model = c.env.GEMINI_MODEL || 'gemini-flash-latest';`.
2. **Code-splitting:** Use `React.lazy` + `Suspense` for `CanvasStudio`, `NotesPdfView`, and `AiConsoleModal`. Verify main entry JS chunk drops well below `400 kB` (or clearly split from `tldraw` chunk).
3. **Note on `apps/web/src/components/CanvasStudio.tsx` tests:** Export pure canvas helper (`isCanvasNote()`, `serializeCanvasSnapshot()`, `parseCanvasSnapshot()`) in `packages/shared` (or `apps/web/src/lib/canvas.ts`) and add unit tests covering round-trip + malformed JSON + Obsidian exporter skip!

---

## 5. Verification Checklist (Acceptance Gate)
- [ ] `bun test packages/shared apps/api scripts` passes (including new Obsidian skip test for `Canvas` notes).
- [ ] `bun run typecheck` passes across all 3 packages (`@triage/shared`, `@triage/api`, `@triage/web`).
- [ ] `bun run --cwd apps/web build` succeeds cleanly with `CanvasStudio` / `tldraw` in a separate async chunk.
- [ ] Zero forbidden patterns: zero `framer-motion` imports, zero emoji icons, zero background orbital SVGs, zero gold-filled buttons, zero permanent floating bottom bar, zero `backdrop-filter` per row, `TJStats` intact.
- [ ] Deployed live QA on `https://triage-crm.tanmayjain.workers.dev` at `390×844`, `820×1180`, `1366×768`, and `1440×900` (Dark + Paper): `0` console errors, `0` CSP violations, zero title truncation on `Today`, working `Canvas Studio` draw + rich text + `ChartCard` + reload persistence, working mobile bottom tabs, working `Sign out`.
