import { describe, expect, it } from 'bun:test';
import {
  CANVAS_FOLDER,
  CANVAS_MAX_CHARS,
  CANVAS_MAX_RECORDS,
  isCanvasNote,
  parseCanvasSnapshot,
  parseChartData,
  serializeCanvasSnapshot,
} from './canvas.ts';

describe('Canvas Studio pure snapshot & chart helpers', () => {
  it('identifies canvas notes by folder or compact/pretty-printed JSON marker', () => {
    expect(isCanvasNote({ folder: CANVAS_FOLDER, bodyMd: '' })).toBe(true);
    expect(
      isCanvasNote({
        folder: 'General',
        bodyMd: '{"__triageCanvas":1,"version":1,"snapshot":{}}',
      })
    ).toBe(true);
    expect(
      isCanvasNote({
        folder: 'General',
        bodyMd: '{\n  "__triageCanvas": 1,\n  "version": 1,\n  "snapshot": {}\n}',
      })
    ).toBe(true);
    expect(isCanvasNote({ folder: 'Academics', bodyMd: '# Normal markdown' })).toBe(false);
    expect(
      isCanvasNote({
        folder: 'General',
        bodyMd: '{"__triageCanvas":2,"version":2,"snapshot":{}}',
      })
    ).toBe(false);
  });

  it('round-trips serialized snapshots and aligns hard limit below NoteSchema cap', () => {
    const sampleSnapshot = {
      document: { store: { 'shape:1': { id: 'shape:1', type: 'geo' } } },
      session: { currentPageId: 'page:page' },
    };
    const serialized = serializeCanvasSnapshot(sampleSnapshot);
    expect(serialized.sizeBytes).toBeGreaterThan(20);
    expect(serialized.exceedsWarnLimit).toBe(false);
    expect(serialized.exceedsHardLimit).toBe(false);
    expect(CANVAS_MAX_CHARS).toBeLessThan(250_000);

    const parsed = parseCanvasSnapshot(serialized.bodyMd);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.snapshot).toEqual(sampleSnapshot);
      expect(parsed.recordCount).toBe(1);
    }

    const oversized = serializeCanvasSnapshot({ blob: 'a'.repeat(CANVAS_MAX_CHARS) });
    expect(oversized.exceedsHardLimit).toBe(true);
    expect(parseCanvasSnapshot(oversized.bodyMd)).toEqual({
      ok: false,
      error: 'CANVAS_TOO_LARGE',
    });
  });

  it('rejects malformed JSON, invalid envelopes, and excessive record counts cleanly', () => {
    expect(parseCanvasSnapshot('')).toEqual({ ok: false, error: 'EMPTY_CANVAS_BODY' });
    expect(parseCanvasSnapshot('{not-json')).toEqual({
      ok: false,
      error: 'MALFORMED_CANVAS_JSON',
    });
    expect(parseCanvasSnapshot('{"foo":"bar"}')).toEqual({
      ok: false,
      error: 'INVALID_CANVAS_ENVELOPE',
    });

    const tooManyStore: Record<string, number> = {};
    for (let i = 0; i <= CANVAS_MAX_RECORDS; i++) {
      tooManyStore[`r${i}`] = 1;
    }
    const tooMany = JSON.stringify({
      __triageCanvas: 1,
      version: 1,
      snapshot: { document: { store: tooManyStore } },
    });
    expect(parseCanvasSnapshot(tooMany)).toEqual({
      ok: false,
      error: 'CANVAS_TOO_MANY_RECORDS',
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
