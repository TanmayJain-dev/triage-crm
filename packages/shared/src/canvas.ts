/**
 * Pure Canvas Studio persistence helpers shared across web UI, tests, and Obsidian export guards.
 * Stores tldraw scene snapshots inside existing `notes` rows with `folder: 'Canvas'` (zero DB migration!).
 */

export const CANVAS_FOLDER = 'Canvas' as const;
export const CANVAS_MARKER_VERSION = 1 as const;
// Aligned strictly below NoteSchema.bodyMd max (250,000 chars) so Canvas saves never silently fail server validation!
export const CANVAS_MAX_CHARS = 240_000;
export const CANVAS_SIZE_WARN_BYTES = 180_000; // Soft warning at ~180 KB before hard 240k-char sync ceiling
export const CANVAS_MAX_RECORDS = 5_000;
export const CANVAS_MAX_NESTING_DEPTH = 32;

export interface TriageCanvasEnvelope {
  __triageCanvas: 1;
  version: 1;
  snapshot: Record<string, unknown>;
}

function isCanvasEnvelopeObject(parsed: unknown): parsed is TriageCanvasEnvelope {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const rec = parsed as Record<string, unknown>;
  return (
    rec['__triageCanvas'] === CANVAS_MARKER_VERSION &&
    rec['version'] === 1 &&
    Boolean(rec['snapshot']) &&
    typeof rec['snapshot'] === 'object' &&
    !Array.isArray(rec['snapshot'])
  );
}

function exceedsMaxDepth(value: unknown, maxDepth: number, depth = 0): boolean {
  if (depth > maxDepth) return true;
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (exceedsMaxDepth(item, maxDepth, depth + 1)) return true;
    }
    return false;
  }
  for (const v of Object.values(value as Record<string, unknown>)) {
    if (exceedsMaxDepth(v, maxDepth, depth + 1)) return true;
  }
  return false;
}

/**
 * Returns true if a Note represents a Canvas Studio scene (by folder OR parsed JSON marker,
 * handling both compact and pretty-printed JSON).
 */
export function isCanvasNote(note: {
  folder?: string | null;
  bodyMd?: string | null;
}): boolean {
  if (note.folder === CANVAS_FOLDER) return true;
  const trimmed = (note.bodyMd ?? '').trimStart();
  if (!trimmed.startsWith('{')) return false;
  // Fast check before JSON.parse so huge non-canvas markdown notes stay cheap
  if (!trimmed.includes('"__triageCanvas"')) return false;
  if (trimmed.length > CANVAS_MAX_CHARS + 50_000) return true;
  try {
    return isCanvasEnvelopeObject(JSON.parse(trimmed));
  } catch {
    return false;
  }
}

/**
 * Serializes a tldraw store snapshot into the canonical `notes.bodyMd` JSON envelope.
 */
export function serializeCanvasSnapshot(snapshot: Record<string, unknown>): {
  bodyMd: string;
  sizeBytes: number;
  charLength: number;
  exceedsWarnLimit: boolean;
  exceedsHardLimit: boolean;
} {
  const envelope: TriageCanvasEnvelope = {
    __triageCanvas: CANVAS_MARKER_VERSION,
    version: 1,
    snapshot,
  };
  const bodyMd = JSON.stringify(envelope);
  const sizeBytes = new TextEncoder().encode(bodyMd).byteLength;
  const charLength = bodyMd.length;
  return {
    bodyMd,
    sizeBytes,
    charLength,
    exceedsWarnLimit: sizeBytes > CANVAS_SIZE_WARN_BYTES || charLength > CANVAS_SIZE_WARN_BYTES,
    exceedsHardLimit: charLength > CANVAS_MAX_CHARS,
  };
}

/**
 * Safely parses a serialized Canvas Studio snapshot from `notes.bodyMd` with strict
 * pre-parse size limits, nesting depth check, and record-count guard.
 */
export function parseCanvasSnapshot(
  bodyMd: string | null | undefined
):
  | { ok: true; snapshot: Record<string, unknown>; recordCount: number }
  | { ok: false; error: string } {
  if (!bodyMd || !bodyMd.trim()) {
    return { ok: false, error: 'EMPTY_CANVAS_BODY' };
  }
  if (bodyMd.length > CANVAS_MAX_CHARS) {
    return { ok: false, error: 'CANVAS_TOO_LARGE' };
  }
  try {
    const parsed = JSON.parse(bodyMd) as unknown;
    if (!isCanvasEnvelopeObject(parsed)) {
      return { ok: false, error: 'INVALID_CANVAS_ENVELOPE' };
    }
    if (exceedsMaxDepth(parsed.snapshot, CANVAS_MAX_NESTING_DEPTH)) {
      return { ok: false, error: 'CANVAS_MAX_DEPTH_EXCEEDED' };
    }
    const doc = parsed.snapshot['document'] as Record<string, unknown> | undefined;
    const store = doc && typeof doc === 'object' ? (doc['store'] as Record<string, unknown> | undefined) : undefined;
    const recordCount =
      store && typeof store === 'object' && !Array.isArray(store)
        ? Object.keys(store).length
        : Object.keys(parsed.snapshot).length;
    if (recordCount > CANVAS_MAX_RECORDS) {
      return { ok: false, error: 'CANVAS_TOO_MANY_RECORDS' };
    }
    return { ok: true, snapshot: parsed.snapshot, recordCount };
  } catch {
    return { ok: false, error: 'MALFORMED_CANVAS_JSON' };
  }
}

export interface ChartDataPoint {
  label: string;
  value: number;
}

/**
 * Parses either JSON array (`[{"label":"A","value":10}]`) or simple `label,value` CSV rows
 * for the custom `ChartCardShape` SVG renderer.
 */
export function parseChartData(raw: string): ChartDataPoint[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        const out: ChartDataPoint[] = [];
        for (const row of parsed) {
          if (row && typeof row === 'object') {
            const rec = row as Record<string, unknown>;
            const label = String(rec['label'] ?? rec['name'] ?? '').trim();
            const value = Number(rec['value'] ?? rec['y'] ?? NaN);
            if (label && Number.isFinite(value)) {
              out.push({ label: label.slice(0, 32), value });
            }
          }
        }
        if (out.length > 0) return out.slice(0, 24);
      }
    } catch {
      // fall through to CSV parser
    }
  }

  const points: ChartDataPoint[] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const cleaned = line.trim();
    if (!cleaned) continue;
    const parts = cleaned.split(',');
    if (parts.length < 2) continue;
    const label = (parts[0] ?? '').trim();
    const value = Number((parts[1] ?? '').trim());
    if (!label || !Number.isFinite(value)) continue;
    // Skip CSV header row like "label,value"
    if (points.length === 0 && label.toLowerCase() === 'label') continue;
    points.push({ label: label.slice(0, 32), value });
  }
  return points.slice(0, 24);
}
