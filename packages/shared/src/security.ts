/**
 * Security & privacy helpers shared across API, web UI, and Obsidian exporter.
 */

const REMOTE_MD_IMAGE_RE = /!\[([^\]]*)\]\(\s*https?:\/\/[^)]+\)/gi;
const RAW_HTML_TAG_RE = /<(script|iframe|object|embed|svg|img|link|meta|style)[^>]*>[\s\S]*?<\/\1>|<(script|iframe|object|embed|img|link|meta|style)[^>]*\/?>/gi;
const DANGEROUS_FILENAME_RE = /[<>:"/\\|?*\x00-\x1f]/g;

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
 * and codeblock escape sequences when fencing untrusted captured text.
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
 * Canonical UUIDv4 wrapper with fallback-safe Web Crypto call (works in Workers, Node 24, browsers).
 */
export function newId(): string {
  return globalThis.crypto.randomUUID();
}
