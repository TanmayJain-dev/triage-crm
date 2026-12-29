import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportNotesToVault } from './export-obsidian.mjs';

const tempDirs = [];
function makeVault() {
  const dir = mkdtempSync(join(tmpdir(), 'triage-vault-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop(), { recursive: true, force: true });
});

describe('1-way Obsidian exporter', () => {
  it('writes atomically inside Triage/ subfolder with fenced untrusted text & sanitized path', () => {
    const vault = makeVault();
    const res = exportNotesToVault(vault, [
      {
        id: '11111111-2222-4333-8444-555555555555',
        title: '../../Sneaky Note',
        folder: '../Outside',
        bodyMd: 'Summary ![](https://evil.tld/track.png)\n<% tp.system.exec("x") %>',
        updatedAt: '2026-12-28T16:00:00Z',
        version: 1,
      },
    ]);

    expect(res.exported).toBe(1);
    expect(res.conflicts).toBe(0);
    // Nothing written outside Triage/
    const targetPath = res.paths[0];
    expect(targetPath.startsWith(join(vault, 'Triage'))).toBe(true);
    const md = readFileSync(targetPath, 'utf8');
    expect(md).toContain('triage_hash:');
    expect(md).not.toContain('evil.tld');
    expect(md).not.toContain('<%');
    // .tmp cleaned up after atomic rename
    expect(existsSync(join(vault, 'Triage', '.tmp'))).toBe(true);
  });

  it('writes a .conflict.md instead of clobbering manual Obsidian edits', () => {
    const vault = makeVault();
    const note = {
      id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      title: 'Discrete Math',
      folder: 'Academics',
      bodyMd: 'Original exported text',
      updatedAt: '2026-12-28T16:00:00Z',
      version: 1,
    };
    const first = exportNotesToVault(vault, [note]);
    const filePath = first.paths[0];

    // User edits file manually inside Obsidian
    const original = readFileSync(filePath, 'utf8');
    writeFileSync(filePath, original + '\nMy hand-written addition\n', 'utf8');

    const second = exportNotesToVault(vault, [
      { ...note, bodyMd: 'New server update', version: 2 },
    ]);
    expect(second.conflicts).toBe(1);
    // Hand-written edit stays intact!
    expect(readFileSync(filePath, 'utf8')).toContain('My hand-written addition');
    expect(existsSync(second.conflictPaths[0])).toBe(true);
    expect(readFileSync(second.conflictPaths[0], 'utf8')).toContain('New server update');
  });

  it('treats frontmatter-only edits and missing triage_hash as conflicts without overwriting', () => {
    const vault = makeVault();
    const note = {
      id: '99999999-8888-4777-8666-555555555555',
      title: 'Frontmatter Guard',
      folder: 'Academics',
      bodyMd: 'Stable body',
      updatedAt: '2026-12-28T16:00:00Z',
      version: 1,
    };
    const first = exportNotesToVault(vault, [note]);
    const filePath = first.paths[0];

    // Tamper frontmatter only
    const editedFm = readFileSync(filePath, 'utf8').replace("folder: 'Academics'", "folder: 'MyCustomTag'");
    writeFileSync(filePath, editedFm, 'utf8');
    const second = exportNotesToVault(vault, [{ ...note, version: 2 }]);
    expect(second.conflicts).toBe(1);
    expect(readFileSync(filePath, 'utf8')).toContain("folder: 'MyCustomTag'");

    // Remove triage_hash entirely -> must still treat as conflict, never overwrite
    const stripped = readFileSync(filePath, 'utf8').replace(/^triage_hash:.*\n/m, '');
    writeFileSync(filePath, stripped, 'utf8');
    const third = exportNotesToVault(vault, [{ ...note, bodyMd: 'v3', version: 3 }]);
    expect(third.conflicts).toBe(1);
    expect(readFileSync(filePath, 'utf8')).toContain('Stable body');
  });

  it('skips Canvas Studio notes (folder Canvas or compact/pretty-printed __triageCanvas JSON)', () => {
    const vault = makeVault();
    const res = exportNotesToVault(vault, [
      {
        id: 'cccccccc-1111-4222-8333-444444444444',
        title: 'System Architecture Board',
        folder: 'Canvas',
        bodyMd: '{"__triageCanvas":1,"version":1,"snapshot":{"document":{}}}',
        updatedAt: '2026-12-29T10:00:00Z',
        version: 1,
      },
      {
        id: 'dddddddd-1111-4222-8333-444444444444',
        title: 'Marker Only Canvas',
        folder: 'General',
        bodyMd: '{\n  "__triageCanvas": 1,\n  "version": 1,\n  "snapshot": {}\n}',
        updatedAt: '2026-12-29T10:00:00Z',
        version: 1,
      },
      {
        id: 'eeeeeeee-1111-4222-8333-444444444444',
        title: 'Regular Note',
        folder: 'Academics',
        bodyMd: 'Normal markdown content',
        updatedAt: '2026-12-29T10:00:00Z',
        version: 1,
      },
    ]);

    expect(res.exported).toBe(1);
    expect(res.skipped).toBe(2);
    expect(res.paths.length).toBe(1);
    expect(res.paths[0]).toContain('Regular-Note');
  });
});
