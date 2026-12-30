#!/usr/bin/env node
/**
 * Zero-dependency local-first mirror & sync engine for Triage CRM.
 *
 * Syncs Google Drive `Triage/` -> `<localRoot>/` (default `~/Triage/`),
 * caches offline Academics data in `<localRoot>/.triage-cache/` (chmod 0600),
 * and exports Markdown notes 1-way into `<vaultRoot>/Triage/`.
 *
 * Security:
 * - Never hardcodes, stores, or prints passwords, cookies, or tokens.
 * - Reads TRIAGE_PASSWORD from env var (or prompts with hidden echo on TTY).
 * - Atomic writes via `<localRoot>/.triage-tmp/` + rename.
 * - Strict path containment and symlink refusal.
 * - Safe by default: never deletes remote Drive files.
 *
 * Usage:
 *   TRIAGE_PASSWORD="..." node scripts/sync-local.mjs [--dir ~/Triage] [--vault ~/Documents/ObsidianVault]
 *     [--url https://triage-crm.tanmayjain.workers.dev] [--pull-only] [--seed] [--dry-run] [--json]
 */

import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { exportNotesToVault } from './export-obsidian.mjs';

const DEFAULT_URL = 'https://triage-crm.tanmayjain.workers.dev';
const DEFAULT_LOCAL_DIR = join(homedir(), 'Triage');
const DEFAULT_VAULT_DIR = join(homedir(), 'Documents', 'ObsidianVault');
const DEFAULT_SEED_DIRS = [
  join(homedir(), 'Desktop', 'Workspaces', 'Academics', 'College'),
  join(homedir(), 'Downloads', 'Career & Personal', 'Certificates'),
  join(homedir(), 'Downloads', 'Academic', 'Records'),
  join(homedir(), 'Downloads', 'Academic', 'MAIT'),
];
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const DANGEROUS_SEG_RE = /[<>:"/\\|?*\x00-\x1f]/g;

function sanitizeSegment(input, maxLen = 140) {
  const cleaned = String(input ?? '')
    .replace(DANGEROUS_SEG_RE, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .trim()
    .slice(0, maxLen);
  return cleaned || 'untitled';
}

function assertInsideRoot(rootDir, targetPath) {
  const realRoot = realpathSync(resolve(rootDir));
  const resolved = resolve(targetPath);
  if (resolved !== realRoot && !resolved.startsWith(realRoot + sep)) {
    throw new Error(`Refusing path outside root: ${resolved}`);
  }
  const parent = dirname(resolved);
  if (existsSync(parent)) {
    const realParent = realpathSync(parent);
    if (realParent !== realRoot && !realParent.startsWith(realRoot + sep)) {
      throw new Error(`Refusing symlink escape outside root: ${parent}`);
    }
  }
  if (existsSync(resolved) && lstatSync(resolved).isSymbolicLink()) {
    throw new Error(`Refusing symlink target: ${resolved}`);
  }
  return resolved;
}

function sha256File(filePath) {
  const buf = readFileSync(filePath);
  return createHash('sha256').update(buf).digest('hex');
}

function atomicWriteBytes(tmpDir, targetPath, data, mode = undefined) {
  const tmpName = `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const tmpPath = join(tmpDir, tmpName);
  try {
    writeFileSync(tmpPath, data);
    if (mode !== undefined) {
      chmodSync(tmpPath, mode);
    }
    renameSync(tmpPath, targetPath);
  } catch (err) {
    if (existsSync(tmpPath)) {
      try { unlinkSync(tmpPath); } catch { /* ignore */ }
    }
    throw err;
  }
}

function atomicWriteJson(tmpDir, targetPath, obj, mode = 0o600) {
  atomicWriteBytes(tmpDir, targetPath, Buffer.from(JSON.stringify(obj, null, 2) + '\n', 'utf8'), mode);
}

function atomicCopyFile(tmpDir, srcPath, targetPath) {
  const tmpName = `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const tmpPath = join(tmpDir, tmpName);
  try {
    copyFileSync(srcPath, tmpPath);
    renameSync(tmpPath, targetPath);
  } catch (err) {
    if (existsSync(tmpPath)) {
      try { unlinkSync(tmpPath); } catch { /* ignore */ }
    }
    throw err;
  }
}

function indexSeedFiles(dirs) {
  // Map `${filename.toLowerCase()}::${size}` -> absolute path for bandwidth-saving exact matches
  const map = new Map();
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      const full = join(dir, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile()) {
        try {
          const st = statSync(full);
          const key = `${ent.name.toLowerCase()}::${st.size}`;
          if (!map.has(key)) map.set(key, full);
        } catch {
          // skip unreadable
        }
      }
    }
  };
  for (const d of dirs) walk(d);
  return map;
}

function mimeFromName(name) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.md')) return 'text/markdown';
  if (lower.endsWith('.txt')) return 'text/plain';
  if (lower.endsWith('.csv')) return 'text/csv';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (lower.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (lower.endsWith('.pptx')) return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  if (lower.endsWith('.zip')) return 'application/zip';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  return 'application/octet-stream';
}

function promptPassword(promptText) {
  return new Promise((resolvePw) => {
    if (!process.stdin.isTTY) {
      resolvePw('');
      return;
    }
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    const origWrite = rl._writeToOutput;
    rl._writeToOutput = (str) => {
      if (str.includes(promptText)) origWrite.call(rl, str);
    };
    rl.question(promptText, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolvePw(answer);
    });
  });
}

function parseArgs(argv) {
  const opts = {
    url: (process.env.TRIAGE_URL || DEFAULT_URL).replace(/\/+$/, ''),
    dir: DEFAULT_LOCAL_DIR,
    vault: DEFAULT_VAULT_DIR,
    pullOnly: false,
    seed: false,
    dryRun: false,
    json: false,
    seedDirs: [...DEFAULT_SEED_DIRS],
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url' && argv[i + 1]) opts.url = argv[++i].replace(/\/+$/, '');
    else if (a === '--dir' && argv[i + 1]) opts.dir = resolve(argv[++i]);
    else if (a === '--vault' && argv[i + 1]) opts.vault = resolve(argv[++i]);
    else if (a === '--pull-only') opts.pullOnly = true;
    else if (a === '--seed') opts.seed = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--seed-dir' && argv[i + 1]) opts.seedDirs.push(resolve(argv[++i]));
  }
  return opts;
}

class TriageClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookie = '';
  }

  async login(password) {
    const res = await fetch(`${this.baseUrl}/api/auth/login/password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'TriageLocalSync/1.0',
      },
      body: JSON.stringify({ password }),
    });
    if (!res.ok) {
      throw new Error(`Login failed (HTTP ${res.status})`);
    }
    const setCookies =
      typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : [res.headers.get('set-cookie')].filter(Boolean);
    const jar = [];
    for (const sc of setCookies) {
      const pair = String(sc).split(';')[0]?.trim();
      if (pair) jar.push(pair);
    }
    this.cookie = jar.join('; ');
    if (!this.cookie) {
      throw new Error('Login succeeded but no session cookie received');
    }
  }

  async getJson(path) {
    const res = await fetch(`${this.baseUrl}${path}`, {
      headers: { Cookie: this.cookie, Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`GET ${path} -> HTTP ${res.status}`);
    }
    return res.json();
  }

  async postJson(path, body) {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: {
        Cookie: this.cookie,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      throw new Error(`POST ${path} -> HTTP ${res.status}`);
    }
    return res.json();
  }

  async downloadFileBytes(fileId) {
    let lastErr;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetch(
          `${this.baseUrl}/api/drive/files/${encodeURIComponent(fileId)}/content`,
          { headers: { Cookie: this.cookie } }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return Buffer.from(await res.arrayBuffer());
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 400 * attempt));
      }
    }
    throw lastErr;
  }

  async uploadFile(localPath, folderPath) {
    const buf = readFileSync(localPath);
    const name = basename(localPath);
    const form = new FormData();
    form.append('file', new Blob([buf], { type: mimeFromName(name) }), name);
    form.append('folderPath', folderPath);
    const res = await fetch(`${this.baseUrl}/api/drive/files/upload`, {
      method: 'POST',
      headers: { Cookie: this.cookie },
      body: form,
    });
    if (!res.ok) throw new Error(`Upload failed (HTTP ${res.status})`);
    return res.json();
  }

  async replaceFile(fileId, localPath) {
    const buf = readFileSync(localPath);
    const name = basename(localPath);
    const res = await fetch(
      `${this.baseUrl}/api/drive/files/${encodeURIComponent(fileId)}/content`,
      {
        method: 'PUT',
        headers: {
          Cookie: this.cookie,
          'Content-Type': mimeFromName(name),
        },
        body: buf,
      }
    );
    if (!res.ok) throw new Error(`Replace failed (HTTP ${res.status})`);
    return res.json();
  }

  async listFolderAll(folderId) {
    const files = [];
    const seenIds = new Set();
    let pageToken = '';
    for (let page = 0; page < 40; page++) {
      const qs = new URLSearchParams({ folderId, pageSize: '100' });
      if (pageToken) qs.set('pageToken', pageToken);
      const data = await this.getJson(`/api/drive/files?${qs.toString()}`);
      let added = 0;
      if (Array.isArray(data.files)) {
        for (const f of data.files) {
          if (f?.id && !seenIds.has(f.id)) {
            seenIds.add(f.id);
            files.push(f);
            added += 1;
          }
        }
      }
      if (!data.nextPageToken || added === 0) break;
      pageToken = String(data.nextPageToken);
    }
    return files;
  }
}

function collectLocalFiles(rootDir, skipNames = new Set(['.triage-cache', '.triage-tmp'])) {
  const results = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (skipNames.has(ent.name) || ent.name.startsWith('.tmp-')) continue;
      if (ent.name.includes('.conflict-')) continue;
      const full = join(dir, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) {
        const rel = relative(rootDir, full).split(sep).join('/');
        results.push({ full, rel, stat: statSync(full) });
      }
    }
  };
  walk(rootDir);
  return results;
}

async function run() {
  const opts = parseArgs(process.argv.slice(2));
  const password = process.env.TRIAGE_PASSWORD || (await promptPassword('Triage password: '));
  if (!password) {
    console.error('Missing TRIAGE_PASSWORD (set env var or run interactively).');
    process.exit(1);
  }

  const localRoot = opts.dir;
  const cacheDir = join(localRoot, '.triage-cache');
  const tmpDir = join(localRoot, '.triage-tmp');
  mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
  mkdirSync(tmpDir, { recursive: true, mode: 0o700 });
  try { chmodSync(cacheDir, 0o700); } catch { /* ignore */ }

  const log = (...args) => {
    if (!opts.json) console.log(...args);
  };

  const client = new TriageClient(opts.url);
  await client.login(password);
  log(`[sync] Authenticated to ${opts.url}`);

  // 1. Pull offline metadata caches (Academics config, results, internals, attendance, sync snapshot)
  const summary = {
    startedAt: new Date().toISOString(),
    localRoot,
    vaultRoot: opts.vault,
    pulled: 0,
    seeded: 0,
    skipped: 0,
    uploaded: 0,
    updatedRemote: 0,
    conflicts: 0,
    failed: 0,
    totalBytes: 0,
    totalFiles: 0,
    notesExported: 0,
    notesSkipped: 0,
    notesConflicts: 0,
    errors: [],
  };

  const [snapshot, academicsCfg, cachedResults, cachedInternals, cachedAtt] = await Promise.all([
    client.getJson('/api/sync/snapshot').catch(() => null),
    client.getJson('/api/academics/config').catch(() => null),
    client.getJson('/api/academics/results').catch(() => null),
    client.getJson('/api/academics/internal-marks').catch(() => null),
    client.getJson('/api/academics/attendance').catch(() => null),
  ]);

  if (!opts.dryRun) {
    if (academicsCfg?.config) {
      atomicWriteJson(tmpDir, join(cacheDir, 'academics-config.json'), academicsCfg.config);
    }
    if (cachedResults) {
      atomicWriteJson(tmpDir, join(cacheDir, 'results.json'), cachedResults);
    }
    if (cachedInternals) {
      atomicWriteJson(tmpDir, join(cacheDir, 'internal-marks.json'), cachedInternals);
    }
    if (cachedAtt) {
      atomicWriteJson(tmpDir, join(cacheDir, 'attendance.json'), cachedAtt);
    }
    if (snapshot) {
      atomicWriteJson(tmpDir, join(cacheDir, 'snapshot.json'), snapshot);
    }
  }

  // 2. 1-way Markdown export into ObsidianVault/Triage/
  const snapshotNotes = snapshot?.entities?.note ?? snapshot?.notes ?? [];
  if (Array.isArray(snapshotNotes) && snapshotNotes.length > 0 && !opts.dryRun) {
    try {
      mkdirSync(opts.vault, { recursive: true });
      const noteSum = exportNotesToVault(opts.vault, snapshotNotes);
      summary.notesExported = noteSum.exported;
      summary.notesSkipped = noteSum.skipped;
      summary.notesConflicts = noteSum.conflicts;
      log(
        `[obsidian] exported=${noteSum.exported} skipped=${noteSum.skipped} conflicts=${noteSum.conflicts}`
      );
    } catch (err) {
      summary.errors.push(`obsidian: ${err.message}`);
    }
  }

  // 3. Load previous manifest
  const manifestPath = join(cacheDir, 'sync-manifest.json');
  let prevManifest = { files: {} };
  if (existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
      if (parsed && typeof parsed.files === 'object') prevManifest = parsed;
    } catch {
      prevManifest = { files: {} };
    }
  }
  const seedMap = opts.seed ? indexSeedFiles(opts.seedDirs) : new Map();
  if (opts.seed) {
    log(`[seed] Indexed ${seedMap.size} existing local source files for zero-download reuse`);
  }

  // 4. Find Drive `Triage` root folder and walk full tree
  const ensuredRoot = await client.postJson('/api/academics/folders/ensure', { path: 'Triage' });
  if (!ensuredRoot?.folderId) {
    throw new Error('Could not locate Triage root folder on Google Drive (is Drive connected?)');
  }

  const remoteFiles = new Map(); // relPath -> remote meta
  const remoteById = new Map();
  const folderTree = {}; // folderPath -> { folderId, files: [] }

  const walkRemote = async (folderId, folderPath, relPrefix) => {
    const items = await client.listFolderAll(folderId);
    const nonFolderFiles = [];
    for (const item of items) {
      const safeName = sanitizeSegment(item.name);
      if (item.mimeType === FOLDER_MIME) {
        const subFolderPath = `${folderPath}/${item.name}`;
        const subRel = relPrefix ? `${relPrefix}/${safeName}` : safeName;
        await walkRemote(item.id, subFolderPath, subRel);
        continue;
      }
      if (String(item.mimeType ?? '').startsWith('application/vnd.google-apps.')) {
        // Native Google Docs/Sheets/Slides cannot be raw-downloaded directly without export
        continue;
      }
      const relPath = relPrefix ? `${relPrefix}/${safeName}` : safeName;
      const meta = {
        id: item.id,
        name: item.name,
        mimeType: item.mimeType || mimeFromName(item.name),
        sizeBytes: Number(item.size ?? 0),
        modifiedTime: item.modifiedTime || '',
        webViewLink: item.webViewLink || '',
        folderPath,
        localRelPath: relPath,
      };
      remoteFiles.set(relPath, meta);
      remoteById.set(item.id, meta);
      nonFolderFiles.push({
        id: item.id,
        name: item.name,
        mimeType: meta.mimeType,
        size: String(meta.sizeBytes),
        modifiedTime: meta.modifiedTime,
        webViewLink: meta.webViewLink,
      });
    }
    folderTree[folderPath] = { folderId, files: nonFolderFiles };
  };

  log('[drive] Scanning Triage folder tree on Google Drive...');
  await walkRemote(ensuredRoot.folderId, 'Triage', '');
  log(`[drive] Found ${remoteFiles.size} files across ${Object.keys(folderTree).length} folders`);

  const nextManifestFiles = { ...prevManifest.files };

  // 5. Pull remote -> local (with optional seed reuse and conflict guard)
  for (const [relPath, meta] of remoteFiles.entries()) {
    const absPath = assertInsideRoot(localRoot, join(localRoot, ...relPath.split('/')));
    const prev = prevManifest.files[meta.id];
    const existsLocally = existsSync(absPath);

    if (existsLocally) {
      const st = statSync(absPath);
      const localUnchangedSinceManifest =
        prev &&
        prev.localRelPath === relPath &&
        Math.abs(st.mtimeMs - prev.localMtimeMs) < 50 &&
        st.size === prev.localSize;
      const remoteUnchangedSinceManifest =
        prev && prev.modifiedTime === meta.modifiedTime && prev.sizeBytes === meta.sizeBytes;

      if (remoteUnchangedSinceManifest && localUnchangedSinceManifest) {
        summary.skipped += 1;
        summary.totalBytes += st.size;
        summary.totalFiles += 1;
        continue;
      }

      if (remoteUnchangedSinceManifest && !localUnchangedSinceManifest && prev) {
        // Local file edited; leave for push phase!
        summary.totalBytes += st.size;
        summary.totalFiles += 1;
        continue;
      }

      if (!prev && st.size === meta.sizeBytes) {
        // Already matches exact size on disk (e.g. previous partial run)
        nextManifestFiles[meta.id] = {
          ...meta,
          localMtimeMs: st.mtimeMs,
          localSize: st.size,
          sha256: sha256File(absPath),
        };
        summary.skipped += 1;
        summary.totalBytes += st.size;
        summary.totalFiles += 1;
        continue;
      }

      // Both remote and local changed -> preserve conflict copy instead of clobbering!
      if (prev && !localUnchangedSinceManifest && !remoteUnchangedSinceManifest) {
        if (!opts.dryRun) {
          const stamp = new Date().toISOString().replace(/[:.]/g, '-');
          const conflictPath = assertInsideRoot(localRoot, `${absPath}.conflict-${stamp}`);
          const bytes = await client.downloadFileBytes(meta.id);
          atomicWriteBytes(tmpDir, conflictPath, bytes);
        }
        summary.conflicts += 1;
        summary.totalFiles += 1;
        continue;
      }
    }

    // Try exact-name + exact-size local seed match first to save Wi-Fi bandwidth
    const seedKey = `${meta.name.toLowerCase()}::${meta.sizeBytes}`;
    const seedPath = meta.sizeBytes > 0 ? seedMap.get(seedKey) : undefined;

    if (opts.dryRun) {
      log(`[dry-run] ${seedPath ? 'SEED' : 'PULL'} ${relPath} (${meta.sizeBytes} B)`);
      summary[seedPath ? 'seeded' : 'pulled'] += 1;
      summary.totalBytes += meta.sizeBytes;
      summary.totalFiles += 1;
      continue;
    }

    try {
      mkdirSync(dirname(absPath), { recursive: true });
      if (seedPath && existsSync(seedPath)) {
        atomicCopyFile(tmpDir, seedPath, absPath);
        summary.seeded += 1;
      } else {
        const bytes = await client.downloadFileBytes(meta.id);
        atomicWriteBytes(tmpDir, absPath, bytes);
        summary.pulled += 1;
      }
      const st = statSync(absPath);
      nextManifestFiles[meta.id] = {
        ...meta,
        localMtimeMs: st.mtimeMs,
        localSize: st.size,
        sha256: sha256File(absPath),
      };
      summary.totalBytes += st.size;
      summary.totalFiles += 1;
      if ((summary.pulled + summary.seeded) % 25 === 0) {
        log(
          `[progress] pulled=${summary.pulled} seeded=${summary.seeded} skipped=${summary.skipped} failed=${summary.failed}`
        );
      }
    } catch (err) {
      summary.failed += 1;
      summary.errors.push(`pull ${relPath}: ${err.message}`);
    }
  }

  // 6. Push local additions / edits -> Drive (unless --pull-only)
  if (!opts.pullOnly) {
    const localFiles = collectLocalFiles(localRoot);
    for (const lf of localFiles) {
      const remoteMeta = remoteFiles.get(lf.rel);
      if (!remoteMeta) {
        // Brand-new local file dropped into ~/Triage/... -> upload to Drive
        const relDir = dirname(lf.rel);
        const targetFolder = relDir === '.' ? 'Triage/Inbox' : `Triage/${relDir}`;
        if (opts.dryRun) {
          log(`[dry-run] UPLOAD ${lf.rel} -> ${targetFolder}`);
          summary.uploaded += 1;
          continue;
        }
        try {
          const uploaded = await client.uploadFile(lf.full, targetFolder);
          const fileId = uploaded.id;
          nextManifestFiles[fileId] = {
            id: fileId,
            name: uploaded.name || basename(lf.full),
            mimeType: uploaded.mimeType || mimeFromName(lf.full),
            sizeBytes: Number(uploaded.size ?? lf.stat.size),
            modifiedTime: uploaded.modifiedTime || new Date().toISOString(),
            webViewLink: uploaded.webViewLink || '',
            folderPath: targetFolder,
            localRelPath: lf.rel,
            localMtimeMs: lf.stat.mtimeMs,
            localSize: lf.stat.size,
            sha256: sha256File(lf.full),
          };
          summary.uploaded += 1;
          summary.totalFiles += 1;
          summary.totalBytes += lf.stat.size;
        } catch (err) {
          summary.failed += 1;
          summary.errors.push(`upload ${lf.rel}: ${err.message}`);
        }
        continue;
      }

      // Existing file — check if locally edited since last manifest
      const prev = prevManifest.files[remoteMeta.id];
      if (
        prev &&
        (Math.abs(lf.stat.mtimeMs - prev.localMtimeMs) >= 50 || lf.stat.size !== prev.localSize) &&
        prev.modifiedTime === remoteMeta.modifiedTime
      ) {
        const curHash = sha256File(lf.full);
        if (curHash === prev.sha256) {
          nextManifestFiles[remoteMeta.id] = { ...prev, localMtimeMs: lf.stat.mtimeMs };
          continue;
        }
        if (opts.dryRun) {
          log(`[dry-run] UPDATE ${lf.rel} (${remoteMeta.id})`);
          summary.updatedRemote += 1;
          continue;
        }
        try {
          const replaced = await client.replaceFile(remoteMeta.id, lf.full);
          nextManifestFiles[remoteMeta.id] = {
            ...remoteMeta,
            modifiedTime: replaced.modifiedTime || new Date().toISOString(),
            sizeBytes: Number(replaced.size ?? lf.stat.size),
            localMtimeMs: lf.stat.mtimeMs,
            localSize: lf.stat.size,
            sha256: curHash,
          };
          summary.updatedRemote += 1;
        } catch (err) {
          summary.failed += 1;
          summary.errors.push(`update ${lf.rel}: ${err.message}`);
        }
      }
    }
  }

  // Prune stale IDs no longer on Drive (keep file locally — never auto-delete user files!)
  for (const id of Object.keys(nextManifestFiles)) {
    if (!remoteById.has(id) && !existsSync(join(localRoot, ...nextManifestFiles[id].localRelPath.split('/')))) {
      delete nextManifestFiles[id];
    }
  }

  summary.finishedAt = new Date().toISOString();

  if (!opts.dryRun) {
    atomicWriteJson(tmpDir, manifestPath, {
      version: 1,
      updatedAt: summary.finishedAt,
      files: nextManifestFiles,
    });
    atomicWriteJson(tmpDir, join(cacheDir, 'drive-tree.json'), {
      updatedAt: summary.finishedAt,
      folders: folderTree,
    });
    atomicWriteJson(tmpDir, join(cacheDir, 'local-sync-status.json'), summary);
  }

  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    const mb = (summary.totalBytes / (1024 * 1024)).toFixed(1);
    console.log(
      `[done] total=${summary.totalFiles} (${mb} MB) pulled=${summary.pulled} seeded=${summary.seeded} skipped=${summary.skipped} uploaded=${summary.uploaded} updated=${summary.updatedRemote} conflicts=${summary.conflicts} failed=${summary.failed}`
    );
    if (summary.errors.length > 0) {
      console.error('[errors]', summary.errors.slice(0, 10));
    }
  }

  if (summary.failed > 0) process.exit(2);
}

const isDirect =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirect) {
  run().catch((err) => {
    console.error('[sync-local failed]', err?.message || err);
    process.exit(1);
  });
}
