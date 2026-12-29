#!/usr/bin/env node
/**
 * Zero-dependency 1-way Obsidian Markdown exporter for Triage.
 *
 * Writes exclusively inside `<vaultRoot>/Triage/` using atomic rename via
 * `<vaultRoot>/Triage/.tmp/` (same filesystem mount -> no EXDEV).
 * Never clobbers manual edits in Obsidian: computes LF-normalized SHA-256 hash
 * of existing file content against `triage_hash` in frontmatter and writes
 * `<file>.conflict.md` if modified.
 */

import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const REMOTE_MD_IMAGE_RE = /!\[([^\]]*)\]\(\s*https?:\/\/[^)]+\)/gi;
const RAW_HTML_TAG_RE =
  /<(script|iframe|object|embed|svg|img|link|meta|style)[^>]*>[\s\S]*?<\/\1>|<(script|iframe|object|embed|img|link|meta|style)[^>]*\/?>/gi;
const DANGEROUS_FILENAME_RE = /[<>:"/\\|?*\x00-\x1f]/g;

function sanitizeMarkdownForExport(input) {
  return String(input ?? '')
    .replace(RAW_HTML_TAG_RE, '[removed-html]')
    .replace(REMOTE_MD_IMAGE_RE, '[external-image: $1]');
}

function fenceUntrustedText(raw) {
  const safe = String(raw ?? '')
    .replace(/```/g, '\\`\\`\\`')
    .replace(/~~~/g, '\\~\\~\\~')
    .replace(/<%/g, '< %')
    .replace(/%>/g, '% >');
  return ['~~~text', safe, '~~~'].join('\n');
}

function normalizeForHash(input) {
  return String(input ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trimEnd() + '\n';
}

function sanitizeFilenameSegment(input, maxLen = 60) {
  const cleaned = String(input ?? '')
    .normalize('NFKD')
    .replace(/[^\w\s.-]/g, '')
    .replace(DANGEROUS_FILENAME_RE, '')
    .replace(/\.{2,}/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen);
  return cleaned || 'untitled';
}

function yamlQuote(value) {
  const singleLine = String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
  return `'${singleLine.replace(/'/g, "''")}'`;
}

function sha256Hex(content) {
  return createHash('sha256').update(normalizeForHash(content), 'utf8').digest('hex');
}

function assertInsideRoot(rootDir, targetPath) {
  const resolvedRoot = realpathSync(resolve(rootDir));
  const resolvedTarget = resolve(targetPath);
  if (
    resolvedTarget !== resolvedRoot &&
    !resolvedTarget.startsWith(resolvedRoot + sep)
  ) {
    throw new Error(`Refusing to write outside Triage root: ${resolvedTarget}`);
  }
  // Reject symlink escape on parent directory or existing target file
  const parentDir = dirname(resolvedTarget);
  if (existsSync(parentDir)) {
    const realParent = realpathSync(parentDir);
    if (realParent !== resolvedRoot && !realParent.startsWith(resolvedRoot + sep)) {
      throw new Error(`Refusing to follow symlink outside Triage root: ${parentDir}`);
    }
  }
  if (existsSync(resolvedTarget) && lstatSync(resolvedTarget).isSymbolicLink()) {
    throw new Error(`Refusing to overwrite symlink inside Triage root: ${resolvedTarget}`);
  }
  return resolvedTarget;
}

function hashCanonicalNote(markdown) {
  // Hash full normalized document including frontmatter (excluding the triage_hash line itself)
  const normalized = normalizeForHash(markdown);
  const withoutHashLine = normalized.replace(/^triage_hash:.*\n/m, '');
  return sha256Hex(withoutHashLine);
}

function extractFrontmatterHash(markdown) {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) return { hash: null, body: normalized };
  const fm = match[1] ?? '';
  const body = match[2] ?? '';
  const hashMatch = fm.match(/^triage_hash:\s*['"]?([a-f0-9]{64})['"]?\s*$/m);
  return {
    hash: hashMatch ? hashMatch[1] : null,
    body,
  };
}

function buildSafeBody(note) {
  const sanitized = sanitizeMarkdownForExport(note.bodyMd ?? '');
  const safeTitle = sanitizeMarkdownForExport(String(note.title ?? 'Untitled'))
    .replace(/[\r\n]+/g, ' ')
    .trim();
  const hasTemplateOrDataview =
    /<%|%>|```dataview|~~~|\bdataviewjs\b|\b=\s*this\./i.test(sanitized);
  const bodyContent = hasTemplateOrDataview
    ? fenceUntrustedText(sanitized)
    : sanitized.replace(/<%/g, '< %').replace(/%>/g, '% >');

  return `# ${safeTitle}\n\n${bodyContent.trimEnd()}\n`;
}

function renderNoteMarkdown(note) {
  const body = buildSafeBody(note);
  const frontmatterWithoutHash = [
    '---',
    `triage_id: ${yamlQuote(note.id)}`,
    `title: ${yamlQuote(note.title)}`,
    `folder: ${yamlQuote(note.folder ?? 'General')}`,
    `version: ${Number(note.version ?? 1)}`,
    `updated_at: ${yamlQuote(note.updatedAt ?? new Date().toISOString())}`,
    '---',
    '',
  ].join('\n');
  const hash = hashCanonicalNote(frontmatterWithoutHash + body);
  const frontmatter = frontmatterWithoutHash.replace(
    '---\n',
    `---\ntriage_hash: ${yamlQuote(hash)}\n`
  );

  return { markdown: frontmatter + body, hash, body };
}

function atomicWriteFile(tmpDir, targetPath, content) {
  const tmpName = `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.md`;
  const tmpPath = join(tmpDir, tmpName);
  try {
    writeFileSync(tmpPath, content, 'utf8');
    renameSync(tmpPath, targetPath);
  } catch (err) {
    if (existsSync(tmpPath)) {
      try {
        unlinkSync(tmpPath);
      } catch {
        // best-effort cleanup
      }
    }
    throw err;
  }
}

/**
 * Export an array of Triage notes into `<vaultRoot>/Triage/`.
 * @param {string} vaultRoot
 * @param {Array<{id: string, title: string, folder?: string, bodyMd?: string, updatedAt?: string, version?: number, deletedAt?: string|null}>} notes
 */
function isCanvasExportNote(note) {
  if (note.folder === 'Canvas') return true;
  const trimmed = String(note.bodyMd ?? '').trimStart();
  if (!trimmed.startsWith('{') || !trimmed.includes('"__triageCanvas"')) return false;
  if (trimmed.length > 290_000) return true;
  try {
    const parsed = JSON.parse(trimmed);
    return (
      Boolean(parsed) &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      parsed.__triageCanvas === 1 &&
      parsed.version === 1 &&
      Boolean(parsed.snapshot) &&
      typeof parsed.snapshot === 'object' &&
      !Array.isArray(parsed.snapshot)
    );
  } catch {
    return false;
  }
}

export function exportNotesToVault(vaultRoot, notes) {
  if (!vaultRoot) {
    throw new Error('vaultRoot is required');
  }
  const triageRoot = resolve(vaultRoot, 'Triage');
  const tmpDir = join(triageRoot, '.tmp');
  mkdirSync(tmpDir, { recursive: true });

  const result = {
    exported: 0,
    skipped: 0,
    conflicts: 0,
    paths: [],
    conflictPaths: [],
  };

  for (const note of notes) {
    if (note.deletedAt || isCanvasExportNote(note)) {
      result.skipped += 1;
      continue;
    }

    const safeFolder = sanitizeFilenameSegment(note.folder ?? 'General', 48);
    const safeTitle = sanitizeFilenameSegment(note.title ?? 'untitled', 60);
    const shortId = sanitizeFilenameSegment(String(note.id ?? '').slice(0, 8), 12);
    const folderDir = assertInsideRoot(triageRoot, join(triageRoot, safeFolder));
    mkdirSync(folderDir, { recursive: true });

    const filename = `${safeTitle}-${shortId}.md`;
    const targetPath = assertInsideRoot(triageRoot, join(folderDir, filename));
    const { markdown, hash } = renderNoteMarkdown(note);

    if (existsSync(targetPath)) {
      const existingRaw = readFileSync(targetPath, 'utf8');
      const { hash: storedHash } = extractFrontmatterHash(existingRaw);
      const currentFullHash = hashCanonicalNote(existingRaw);

      if (!storedHash || currentFullHash !== storedHash) {
        // Missing triage_hash OR manual edit to frontmatter/body: NEVER overwrite existing file!
        const conflictStamp = new Date().toISOString().replace(/[:.]/g, '-');
        const conflictFilename = `${safeTitle}-${shortId}.conflict-${conflictStamp}.md`;
        const conflictPath = assertInsideRoot(triageRoot, join(folderDir, conflictFilename));
        atomicWriteFile(tmpDir, conflictPath, markdown);
        result.conflicts += 1;
        result.conflictPaths.push(conflictPath);
        continue;
      }

      if (storedHash === hash) {
        result.skipped += 1;
        result.paths.push(targetPath);
        continue;
      }
    }

    atomicWriteFile(tmpDir, targetPath, markdown);
    result.exported += 1;
    result.paths.push(targetPath);
  }

  return result;
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--vault' && argv[i + 1]) {
      args.vault = argv[++i];
    } else if (token === '--input' && argv[i + 1]) {
      args.input = argv[++i];
    }
  }
  return args;
}

// CLI entry point (Windows & space-safe via fileURLToPath)
const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const { vault, input } = parseCliArgs(process.argv.slice(2));
  if (!vault || !input) {
    console.error(
      'Usage: node scripts/export-obsidian.mjs --vault ~/Documents/ObsidianVault --input export.json'
    );
    process.exit(1);
  }
  const raw = readFileSync(resolve(input), 'utf8');
  const parsed = JSON.parse(raw);
  const notes = Array.isArray(parsed) ? parsed : parsed.notes ?? [];
  const summary = exportNotesToVault(resolve(vault), notes);
  console.log(
    JSON.stringify(
      {
        exported: summary.exported,
        skipped: summary.skipped,
        conflicts: summary.conflicts,
        conflictPaths: summary.conflictPaths,
      },
      null,
      2
    )
  );
}
