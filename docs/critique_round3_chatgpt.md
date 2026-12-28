# Round 3 Tie-Breaker Critique — ChatGPT (`Think`, 8m 8s)

- **URL:** https://chatgpt.com/c/6b3286c8-0870-83ec-87b8-21087dc8ab24
- **Date:** 2026-12-28

## Adjudicated Verdicts
1. **Drive PDF CORS & Proxy:** Direct Drive API fetch (`files.get?alt=media` + `Authorization: Bearer` in memory, NEVER `?access_token=`, -> Blob -> native viewer). No CF Worker Range proxy or `pdf.js` in `v1a`! (Reserve proxy only for huge files / custom annotations later.)
2. **Google OAuth `Personal` Mode & Apps Script:** Google **does** document `Personal` user type (owner-only, no verification, no 7-day expiry, no unverified warning; one-time choice at project creation). Apps Script is a 5-min poller (not push webhook) supporting custom `Authorization: Bearer` headers via `UrlFetchApp` (20k fetches/day, 90 min/day runtime).
3. **Sync Protocol:** Reject steady-state full-snapshot pulls (burns Neon Free 5 GB egress in ~200–500 pulls). Lock **`outbox {op_id, entity_id, base_version, patch}` + `applied_ops` + conditional `UPDATE ... WHERE id=? AND version=base_version` + `sync_meta` `SELECT ... FOR UPDATE` + append-only `sync_changes.seq` delta pull (`seq > $last AND seq <= $high_water`) + `410 Gone` snapshot recovery only.** Zero HLC, zero advisory lock.
4. **Auth on Linux + Android:** WebAuthn Passkeys (Chrome stable on Linux supports Google Password Manager synced passkeys; test exact browser build in Phase 0) + opaque hashed `HttpOnly; Secure; SameSite=Lax` persistent session cookie + 128-bit SHA-256 recovery codes. Zero Argon2id/scrypt/PBKDF2 in Worker 10 ms CPU! PRF optional only.
5. **Workers + Neon + Backup + AI Privacy:** Hono + Static Assets + **Hyperdrive + per-request `pg.Client`** (`nodejs_compat`, no global `Pool`). Local Linux encrypted `pg_dump` (Neon Free restore window = 6h). NO private CRM content sent to free-tier LLMs (Gemini unpaid trains/human review; Groq/OpenRouter retention varies — public/redacted text opt-in only!).
6. **Desktop Low-RAM & Glass CSS:** Chromium/Chrome `--app=` PWA (no Tauri in `v1a`; WebKitGTK lacks WebAuthn; note `--app=` saves a *second* browser engine, doesn't shrink Chromium itself). Modest LZ4 `zram` + optional 40-line read-only Bash RAM notifier (avoid `earlyoom` default kill surprises). **Zero-blur Champagne Gold Glass CSS baseline** (`body::before` radial gradient + `rgb(22 22 28 / .72)` + `inset 0 1px 0`).

## Final Remaining Decision Before Real Data
- **Confidentiality boundary:** Explicitly record **Plaintext server-side sync** (simpler, searchable, independent encrypted backups, zero false "E2EE" claim) vs **Client-side E2EE** (complex multi-device recovery + Web Crypto cost on no-AES-NI `i3-3217U`).
