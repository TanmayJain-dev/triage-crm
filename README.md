# Triage (`v1a` MVP)

Strictly single-user, offline-first personal CRM and Life OS built for low-RAM Linux (`i3-3217U`, ~3.8 GB RAM, HDD) and Android Chrome on a **$0/mo, zero-credit-card** stack.

## Architecture Summary

- **Web PWA (`apps/web`)**: React 19 + Vite + Tailwind v4 + Dexie v4 (`durability: 'strict'` on `outbox` and `drafts` only) + Champagne Gold Obsidian Glass zero-blur baseline + Paper daylight mode + 390px Mobile Agenda.
- **API Worker (`apps/api`)**: Hono + Cloudflare Workers Free + Worker Static Assets + Hyperdrive (per-request `pg.Client`, never global `Pool`) + Neon Free Postgres.
- **Shared (`packages/shared`)**: Zod domain & sync schemas, strict `ProposalPlanSchema` (`attendees: z.array(z.never()).max(0)`), Markdown/filename sanitization.
- **Scripts (`scripts/`)**: Zero-dep 1-way Obsidian exporter (`export-obsidian.mjs`), Gmail `label:Triage` Apps Script poller (`apps-script-gmail.gs`), encrypted local Neon backup (`backup-neon.sh`).

## Quick Local Start (Demo Mode Works Immediately)

```bash
bun install
bun test
bun run typecheck
bun run dev:web
```

When no Neon/Hyperdrive database is bound, `apps/web` starts in **Local Demo Mode** pre-seeded with MAIT Sem 3/4 items and your 9 repositories. Use **Settings -> Clear sample data** to wipe sample records in one click.

## Production Setup Checklist ($0 / No Card)

### 1. Neon Free Postgres + Schema
1. Create a Neon Free project (cap compute to `0.25 CU`, 5-minute idle suspend).
2. Apply `apps/api/src/db/migrations/0001_initial.sql`:
   ```bash
   psql "$DATABASE_URL" -f apps/api/src/db/migrations/0001_initial.sql
   psql "$DATABASE_URL" -f apps/api/src/db/migrations/0002_auth_rate_limits.sql
   ```
3. Create a dedicated read-only role `triage_backup_ro` for `scripts/backup-neon.sh`.

### 2. Cloudflare Hyperdrive & Worker Secrets
1. Create a Hyperdrive config pointing to your Neon connection string and add the binding to `apps/api/wrangler.jsonc`.
2. Set production secrets via Wrangler (never commit `.dev.vars`):
   ```bash
   cd apps/api
   wrangler secret put DATABASE_URL
   wrangler secret put RP_ID
   wrangler secret put EXPECTED_ORIGIN
   wrangler secret put TELEGRAM_BOT_TOKEN
   wrangler secret put TELEGRAM_ALLOWED_USER_ID
   wrangler secret put TELEGRAM_WEBHOOK_SECRET
   wrangler secret put GMAIL_WEBHOOK_SECRET
   wrangler secret put ENCRYPTION_KEY_V1
   # Optional opt-in AI (public notices / redacted text ONLY on free tier):
   wrangler secret put GEMINI_API_KEY
   ```
3. Build and deploy:
   ```bash
   bun run build
   bun run --cwd apps/api deploy
   ```

### 3. Google Cloud Project (`Personal` OAuth Mode)
1. Create a **fresh** GCP project and select **`Personal`** user type at creation (one-time choice — avoids 7-day Testing token expiry and CASA audit).
2. Enable Google Drive API (`drive.file` scope). Drive tokens stay strictly in RAM in `apps/web/src/lib/drive.ts` (never `localStorage` or `?access_token=`).

### 4. Thorium / Chrome Passkey Enrollment & Recovery
1. Open your deployed Triage URL in **Chrome stable Linux** (or test Thorium separately) and click **Enroll owner passkey**.
2. Save the 8 single-use 128-bit recovery codes offline immediately. Once the first passkey is stored, open registration closes permanently.
3. Enroll Android Chrome as a second passkey while signed in (or using one recovery code).

### 5. Local Encrypted Backups (`scripts/backup-neon.sh`)
Neon Free has a 6-hour restore window. Run weekly locally and copy to an offline USB drive:
```bash
export NEON_RO_DATABASE_URL="postgres://triage_backup_ro:...@ep-xxx.neon.tech/triage?sslmode=require"
export AGE_RECIPIENT="age1..."
chmod +x scripts/backup-neon.sh
./scripts/backup-neon.sh
```

### 6. 1-Way Obsidian Export (`scripts/export-obsidian.mjs`)
Export JSON from **Settings -> Export notes JSON for Obsidian**, then run manually or via a `systemd --user` timer:
```bash
node scripts/export-obsidian.mjs \
  --vault ~/Documents/ObsidianVault \
  --input ~/Downloads/triage-obsidian-export.json
```
Writes strictly inside `~/Documents/ObsidianVault/Triage/` using same-mount atomic renames via `Triage/.tmp/`. Manual edits in Obsidian are never overwritten — conflicting updates are written to `*.conflict.md`.
