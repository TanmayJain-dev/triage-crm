# Read-Only GitHub Audit — ChatGPT (`Think`, 11m 44s)

- **Repo:** `TanmayJain-dev/triage-crm` (private, `main` @ `a9b3722f5b9aec806dada0961ab4e11604927e8b`)
- **Chat URL:** https://chatgpt.com/c/6b3298d1-5078-83ec-8a30-8b30932aa665
- **Date:** 2026-12-28
- **Modifications Made by ChatGPT:** None (strictly read-only).

## Summary of Findings & Remediation Checklist
1. **CRITICAL:** First passkey enrollment publicly claimable (`apps/api/src/auth/routes.ts`) — require `BOOTSTRAP_SECRET` + serialize count+insert with row lock.
2. **HIGH:** Local entity + outbox write non-atomic (`apps/web/src/db/dexie.ts`).
3. **HIGH:** Rejected sync ops dropped without repairing local state (`dexie.ts`, `engine.ts`).
4. **HIGH:** Webhook dedup insert outside capture transaction (`telegram.ts`, `gmail.ts`).
5. **HIGH:** AI preview confirmation not bound to edited text hash + live execution creates duplicate local records (`AiConsoleModal.tsx`, `App.tsx`, `ai/routes.ts`).
6. **HIGH:** First-run client seeds fake `lastSeq = 1042` & skips server history (`App.tsx`, `seed.ts`).
7. **HIGH:** Conflict resolution executes twice across server + client; `resolveConflict()` lacks already-resolved guard (`App.tsx`, `engine.ts`).
8. **HIGH:** Android shared files stored in IDB then discarded by `drainPwaShareQueue()` (`dexie.ts`, `sw.js`).
9. **HIGH:** Offline edits of same entity collide with self (stale `baseVersion`, no outbox coalescing) (`dexie.ts`).
10. **HIGH:** AI proposal execution/undo not failure-atomic (`ai/routes.ts`).
11. **HIGH:** Obsidian exporter frontmatter hash gap, overwrite missing `triage_hash`, fixed `.conflict.md`, missing `realpathSync` symlink guard, unsanitized title heading, `~~~` fence breakout, non-portable `import.meta.url` CLI check (`export-obsidian.mjs`, `security.ts`).
12. **HIGH:** Outbox poison-pill (batch 400 + missing `inFlight` filter + no retry ceiling), unused `drafts` hydration (`NotesPdfView.tsx`), non-transactional recovery code consume + session insert (`auth/routes.ts`), backend outage mistaken for `'demo'` (`api.ts`), missing retention/GC lifecycle.
13. **MEDIUM/CI:** `sw.js` `event.waitUntil()` on background cache refresh, CSP explicit `frame-src blob:`, `backup-neon.sh` atomic temp rename, `ci.yml` strict `--frozen-lockfile` + pinned `bun-version`, dynamic dates in `TimelineView`/`Header`/`MobileAgenda`/`CaptureSheet`, mobile bottom tabs + accessibility semantics, clickable project repo links.
