# Round 2 Critique — Claude (`Sonnet 5.6 High`)

- **URL:** https://claude.ai/chat/b08c5971-bd45-3a02-a1ae-39640ea6621d
- **Date:** 2026-12-28

## Key Findings & Rulings
- **B1 (New BLOCKER — Privacy):** Free-tier Gemini API uses prompts to improve products & human reviewers may read them; CRM stores third-party messages/emails. AI MUST be **opt-in per item with preview**, NEVER auto-run silently. Strict CSP `img-src 'self' data: blob:` blocks Markdown image exfil.
- **B2 (Gemini Wrong on Read-Only):** Preserve offline editing via `outbox` `{op_id, entity_id, base_version, patch}` + atomic `UPDATE ... WHERE id=? AND version=base_version` + `applied_ops` table in same TX. Mismatch keeps both copies -> conflict card (never LWW note bodies). Overlay pending ops on snapshot/rev pull; freeze in-flight op.
- **B3 (New BLOCKER — Durability):** Chrome IndexedDB defaults to `durability: 'relaxed'`. Use `durability: 'strict'` on outbox/drafts + `navigator.storage.persist()` + `"N unsynced"` badge. Never clear outbox on 401/logout/update.
- **B4 (Gemini Wrong on R2):** Cloudflare R2 requires a card/PayPal even on Free tier. Stay on Google Drive (`drive.file`).
- **B5 (New BLOCKER — WebKitGTK):** Linux WebKitGTK has NO WebAuthn — Tauri + Passkeys fails on Linux! Cut Tauri.
- **H1 (Gmail/OAuth):** Google `Personal` user type (must pick at project creation!) avoids CASA & 7-day death. Best Gmail option: **Google Apps Script** pushing ONLY `label:Triage` threads to webhook (zero mail token stored on server!).
- **H2 (Hosting):** **Hono + Static Assets on Cloudflare Workers Free** (100k req/day, 10 ms CPU, I/O wait free — no Argon2id/scrypt).
- **H3 (Neon Free):** 100 CU-hrs/mo, 5 GB egress, suspends after 5m idle. Cap autoscaling 0.25 CU; 15-min poll = ~60 CU-hrs (fits), always-on = ~182 (busts).
- **H4 (Capture):** Test WhatsApp plain-text Share Sheet on Android first; fallback paste box + WhatsApp chat export. Save share in IDB before auth/network.
- **H5 (Backups):** Neon free restore window = 6h. Use `set -o pipefail`, read-only DB role, pull `age`-encrypted dumps off GitHub Actions (artifacts expire!), monthly restore test.
- **H6 (Passkey Linux):** Test Chromium Linux authenticator/Bluetooth QR first; long-lived session + 128-bit recovery codes + close registration after first user.
- **M1 (Glass CSS without Blur):** Fixed `body::before` champagne gold radial glow + `rgb(22 22 28 / .72)` + `1px` champagne border + `inset 0 1px 0` top catch-light = real glassy depth at 0 blur cost!
- **M2 (RAM):** Cut RAM Sentinel; use `zram` + `earlyoom` (avoid `systemd-oomd`).
- **M3 (Obsidian):** Compare hash + `.conflict.md`, sanitize filenames/frontmatter, fence untrusted text against Dataview/Templater execution.
- **M4 (PDFs):** Drop Range proxy & `pdf.js` on desktop (download once, native viewer) — **TO VERIFY in Round 3: Drive `alt=media` CORS blocks browser direct fetch!**
- **M5 (Shared PC):** Cut `:memory:` mode (doesn't stop keyloggers; loses offline edits — use phone).
