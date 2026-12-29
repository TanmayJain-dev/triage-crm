import { describe, expect, it } from 'bun:test';
import {
  CANVAS_FOLDER,
  isCanvasNote,
  parseCanvasSnapshot,
  parseChartData,
  serializeCanvasSnapshot,
} from './canvas.ts';

describe('Canvas Studio pure snapshot & chart helpers', () => {
  it('identifies canvas notes by folder or JSON marker', () => {
    expect(isCanvasNote({ folder: CANVAS_FOLDER, bodyMd: '' })).toBe(true);
    expect(
      isCanvasNote({
        folder: 'General',
        bodyMd: '{"__triageCanvas":1,"version":1,"snapshot":{}}',
      })
    ).toBe(true);
    expect(isCanvasNote({ folder: 'Academics', bodyMd: '# Normal markdown' })).toBe(false);
  });

  it('round-trips serialized snapshots and flags oversized payloads', () => {
    const sampleSnapshot = {
      document: { store: { 'shape:1': { id: 'shape:1', type: 'geo' } } },
      session: { currentPageId: 'page:page' },
    };
    const serialized = serializeCanvasSnapshot(sampleSnapshot);
    expect(serialized.sizeBytes).toBeGreaterThan(20);
    expect(serialized.exceedsWarnLimit).toBe(false);

    const parsed = parseCanvasSnapshot(serialized.bodyMd);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.snapshot).toEqual(sampleSnapshot);
    }
  });

  it('rejects malformed JSON and invalid envelopes cleanly', () => {
    expect(parseCanvasSnapshot('')).toEqual({ ok: false, error: 'EMPTY_CANVAS_BODY' });
    expect(parseCanvasSnapshot('{not-json')).toEqual({
      ok: false,
      error: 'MALFORMED_CANVAS_JSON',
    });
    expect(parseCanvasSnapshot('{"foo":"bar"}')).toEqual({
      ok: false,
      error: 'INVALID_CANVAS_ENVELOPE',
    });
  });

  it('parses both CSV and JSON chart data rows safely', () => {
    expect(parseChartData('label,value\nUnit 1,82\nUnit 2,94\nUnit 3,76')).toEqual([
      { label: 'Unit 1', value: 82 },
      { label: 'Unit 2', value: 94 },
      { label: 'Unit 3', value: 76 },
    ]);
    expect(
      parseChartData('[{"label":"Mon","value":4},{"label":"Tue","value":7}]')
    ).toEqual([
      { label: 'Mon', value: 4 },
      { label: 'Tue', value: 7 },
    ]);
  });
});
