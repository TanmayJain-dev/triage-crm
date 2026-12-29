import { AlertTriangle, Check, Copy, RotateCcw } from 'lucide-react';
import { isCanvasNote, parseCanvasSnapshot } from '@triage/shared';
import type { Item } from '@triage/shared';

interface ConflictCardProps {
  item: Item;
  onResolve: (resolution: 'keep_server' | 'apply_mine' | 'keep_both') => void;
}

function summarizeSnapshotSide(record: Record<string, unknown> | null | undefined, fallback: string): string {
  if (!record) return fallback;
  const body = typeof record['bodyMd'] === 'string' ? record['bodyMd'] : '';
  const folder = typeof record['folder'] === 'string' ? record['folder'] : undefined;
  if (isCanvasNote({ folder, bodyMd: body })) {
    const parsed = parseCanvasSnapshot(body);
    if (parsed.ok) {
      const doc = parsed.snapshot['document'] as { store?: Record<string, unknown> } | undefined;
      const count = doc?.store ? Object.keys(doc.store).length : 0;
      const kb = Math.max(1, Math.round(body.length / 1024));
      return `Canvas drawing (${count} elements · ${kb} KB)`;
    }
    return `Canvas drawing (${Math.max(1, Math.round(body.length / 1024))} KB)`;
  }
  const text = body || (typeof record['title'] === 'string' ? record['title'] : '');
  return text ? text.slice(0, 600) : fallback;
}

export function ConflictCard({ item, onResolve }: ConflictCardProps) {
  const details = item.conflictDetails;
  const serverText = summarizeSnapshotSide(details?.serverSnapshot, 'Removed on another device');
  const localText = summarizeSnapshotSide(details?.localPatch, 'Local change');

  return (
    <div
      className="rounded-[8px] p-4 space-y-3 specular-top"
      style={{
        backgroundColor: 'var(--t-elevated)',
        border: '1px solid var(--t-line-strong)',
      }}
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle
          size={15}
          strokeWidth={1.5}
          className="mt-0.5 shrink-0"
          style={{ color: 'var(--t-warn)' }}
        />
        <div className="min-w-0">
          <div className="text-[13px] font-medium">{item.title}</div>
          <div className="text-xs mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
            {details?.reason === 'edit_vs_delete'
              ? 'Edited offline after being removed on another device'
              : 'Updated on two devices while offline — both versions are preserved'}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
        <div
          className="rounded-[6px] p-3 space-y-1"
          style={{ backgroundColor: 'var(--t-surface)' }}
        >
          <div className="text-[11px] font-medium" style={{ color: 'var(--t-ink-3)' }}>
            Other device
          </div>
          <p className="leading-relaxed m-0 whitespace-pre-wrap break-words" style={{ color: 'var(--t-ink-2)' }}>
            {serverText}
          </p>
        </div>

        <div
          className="rounded-[6px] p-3 space-y-1"
          style={{
            backgroundColor: 'var(--t-surface)',
            border: '1px solid var(--t-line-strong)',
          }}
        >
          <div className="text-[11px] font-medium" style={{ color: 'var(--t-ink-1)' }}>
            This device
          </div>
          <p className="leading-relaxed m-0 whitespace-pre-wrap break-words" style={{ color: 'var(--t-ink-1)' }}>
            {localText}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          onClick={() => onResolve('apply_mine')}
          className="h-7 px-3 rounded-[6px] flex items-center gap-1.5 text-xs font-medium cursor-pointer"
          style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
        >
          <Check size={13} strokeWidth={1.75} />
          <span>Keep mine</span>
        </button>

        <button
          type="button"
          onClick={() => onResolve('keep_server')}
          className="h-7 px-3 rounded-[6px] flex items-center gap-1.5 text-xs row-hover cursor-pointer"
          style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
        >
          <RotateCcw size={13} strokeWidth={1.5} />
          <span>Keep other</span>
        </button>

        <button
          type="button"
          onClick={() => onResolve('keep_both')}
          className="h-7 px-3 rounded-[6px] flex items-center gap-1.5 text-xs row-hover cursor-pointer"
          style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)' }}
        >
          <Copy size={13} strokeWidth={1.5} />
          <span>Keep both</span>
        </button>
      </div>
    </div>
  );
}
