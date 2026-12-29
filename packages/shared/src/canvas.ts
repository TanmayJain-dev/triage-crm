/**
 * Pure Canvas Studio persistence helpers shared across web UI, tests, and Obsidian export guards.
 * Stores tldraw scene snapshots inside existing `notes` rows with `folder: 'Canvas'` (zero DB migration!).
 */

export const CANVAS_FOLDER = 'Canvas' as const;
export const CANVAS_MARKER_VERSION = 1 as const;
export const CANVAS_SIZE_WARN_BYTES = 1_500_000; // 1.5 MB soft warning threshold

export interface TriageCanvasEnvelope {
  __triageCanvas: 1;
  version: 1;
  snapshot: Record<string, unknown>;
}

/**
 * Returns true if a Note represents a Canvas Studio scene (either by folder or JSON marker).
 */
export function isCanvasNote(note: {
  folder?: string | null;
  bodyMd?: string | null;
}): boolean {
  if (note.folder === CANVAS_FOLDER) return true;
  const trimmed = (note.bodyMd ?? '').trimStart();
  return trimmed.startsWith('{"__triageCanvas":1') || trimmed.startsWith('{ "__triageCanvas": 1');
}

/**
 * Serializes a tldraw store snapshot into the canonical `notes.bodyMd` JSON envelope.
 */
export function serializeCanvasSnapshot(snapshot: Record<string, unknown>): {
  bodyMd: string;
  sizeBytes: number;
  exceedsWarnLimit: boolean;
} {
  const envelope: TriageCanvasEnvelope = {
    __triageCanvas: CANVAS_MARKER_VERSION,
    version: 1,
    snapshot,
  };
  const bodyMd = JSON.stringify(envelope);
  const sizeBytes = new TextEncoder().encode(bodyMd).byteLength;
  return {
    bodyMd,
    sizeBytes,
    exceedsWarnLimit: sizeBytes > CANVAS_SIZE_WARN_BYTES,
  };
}

/**
 * Safely parses a serialized Canvas Studio snapshot from `notes.bodyMd`.
 */
export function parseCanvasSnapshot(
  bodyMd: string | null | undefined
):
  | { ok: true; snapshot: Record<string, unknown> }
  | { ok: false; error: string } {
  if (!bodyMd || !bodyMd.trim()) {
    return { ok: false, error: 'EMPTY_CANVAS_BODY' };
  }
  try {
    const parsed = JSON.parse(bodyMd) as Partial<TriageCanvasEnvelope>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.__triageCanvas !== 1 ||
      !parsed.snapshot ||
      typeof parsed.snapshot !== 'object' ||
      Array.isArray(parsed.snapshot)
    ) {
      return { ok: false, error: 'INVALID_CANVAS_ENVELOPE' };
    }
    return { ok: true, snapshot: parsed.snapshot as Record<string, unknown> };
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
