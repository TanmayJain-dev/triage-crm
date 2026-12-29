/**
 * Security, privacy, and local-date helpers shared across API, web UI, and Obsidian exporter.
 */

const REMOTE_MD_IMAGE_RE = /!\[([^\]]*)\]\(\s*https?:\/\/[^)]+\)/gi;
const RAW_HTML_TAG_RE = /<(script|iframe|object|embed|svg|img|link|meta|style)[^>]*>[\s\S]*?<\/\1>|<(script|iframe|object|embed|img|link|meta|style)[^>]*\/?>/gi;
const DANGEROUS_FILENAME_RE = /[<>:"/\\|?*\x00-\x1f]/g;
const LOCAL_DATE_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Strip remote Markdown images & active HTML tags so untrusted notices/emails
 * cannot exfiltrate data via tracking pixels or trigger XSS when exported/rendered.
 */
export function sanitizeMarkdownForExport(input: string): string {
  return input
    .replace(RAW_HTML_TAG_RE, '[removed-html]')
    .replace(REMOTE_MD_IMAGE_RE, '[external-image: $1]');
}

/**
 * Neutralize Obsidian Dataview inline expressions (`= ...`, `js`), Templater tags (`<% ... %>`),
 * and both backtick and tilde codeblock escape sequences when fencing untrusted captured text.
 */
export function fenceUntrustedText(raw: string): string {
  const safe = raw
    .replace(/```/g, '\\`\\`\\`')
    .replace(/~~~/g, '\\~\\~\\~')
    .replace(/<%/g, '< %')
    .replace(/%>/g, '% >');
  return ['~~~text', safe, '~~~'].join('\n');
}

/**
 * Normalize line endings to LF before hashing to prevent Obsidian linter drift false conflicts.
 */
export function normalizeForHash(input: string): string {
  return input.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trimEnd() + '\n';
}

export function sanitizeFilenameSegment(input: string, maxLen = 60): string {
  const cleaned = input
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

/**
 * YAML single-quoted string escaping (prevents frontmatter injection from newlines/colons).
 */
export function yamlQuote(value: string): string {
  const singleLine = value.replace(/[\r\n]+/g, ' ').trim();
  return `'${singleLine.replace(/'/g, "''")}'`;
}

/**
 * Strictly allow only http:// or https:// external URLs (blocks javascript:, data:, vbscript:, etc.).
 */
export function safeExternalUrl(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Format a Date in the device's local timezone (e.g. IST) as YYYY-MM-DD,
 * avoiding UTC off-by-one bugs between 00:00 and 05:30 IST.
 */
export function toLocalDateIso(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Validate a strict calendar YYYY-MM-DD date string.
 */
export function isLocalDateIso(value: string): boolean {
  const match = LOCAL_DATE_ISO_RE.exec(value);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const check = new Date(y, m - 1, d);
  return check.getFullYear() === y && check.getMonth() === m - 1 && check.getDate() === d;
}

/**
 * Human-friendly relative timestamp for calm UI metadata (replaces raw DB version tags).
 */
export function formatRelativeTime(iso: string | null | undefined, nowMs = Date.now()): string {
  if (!iso) return '';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
}

/**
 * Canonical UUIDv4 wrapper with fallback-safe Web Crypto call (works in Workers, Node, browsers).
 */
export function newId(): string {
  return globalThis.crypto.randomUUID();
}
