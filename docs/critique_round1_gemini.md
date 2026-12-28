# Round 1 Critique — Google Gemini (`Neon · High`)

- **URL:** https://gemini.google.com/app/23db52e60387d17b
- **Date:** 2026-12-28

## Key Findings Captured
- **B1:** `opfs-sahpool` exclusive locks break multi-tab; use Dexie.js (IndexedDB) instead.
- **B2:** `gmail.readonly` hits Google CASA Tier 2 audit + 7-day Testing-mode token death; `drive.file` misses externally uploaded PDFs. Suggests Gmail filter forwarding / IMAP + CF R2 free tier (10 GB, $0 egress, native Range & CORS — verify card requirement!).
- **B3:** Argon2id breaks CF Workers 10 ms CPU; use Passkeys + 8 SHA-256 128-bit recovery codes (or `crypto.scrypt` on Node).
- **B4:** Neon HTTP driver can't run interactive tx (`Pool` required); dual-boot 5.5 hr IST RTC clock skew breaks HLC LWW; `SELECT ... FOR UPDATE` beats magic advisory lock integer; enforce `410 FULL_RESYNC_REQUIRED` below GC watermark.
- **B5:** Severe v1a scope creep (14 subsystems) — ruthless cut list proposed.
- **H1:** Drive token-in-URL leak, resumable upload 256 KB multiples + bearer URI + Origin check, IDB LevelDB HDD bloat (cap 50 MB or R2).
- **H2:** Prompt injection bypasses `<untrusted_source>` (isolate context, block GCal `attendees`, strip external Markdown images in Obsidian export); `telegram_update_id` UNIQUE dedup; Shared PC `Clear-Site-Data` + 15m idle cookie.
- **H3:** Tauri v2 WebKitGTK + `WEBKIT_DISABLE_DMABUF_RENDERER=1` + 6 blur layers starves i3-3217U; writing `ram_flight_recorder.json` to spinning HDD at `<550 MB` worsens freeze (use `/dev/shm` + PSI `/proc/pressure/memory` or `earlyoom` + Chrome `--app=` PWA).
- **M1–M5:** WebAuthn RP ID expiry lockout; `event.waitUntil()` before `303` on Android Share Target; Obsidian `.tmp/` on same mount (`EXDEV`) + LF-normalized `triage_hash`; browser cannot read live `<650 MB` RAM; AES-GCM `{key_version, iv, ct, tag}` + AAD.
- **Blind Spots:** Unspecified Hono host runtime (Vercel Hobby Node vs Render sleep vs CF Workers 10 ms); Neon Free compute-hour burn (batch cron 2–4x/day); real weekly `pg_dump` backup.
