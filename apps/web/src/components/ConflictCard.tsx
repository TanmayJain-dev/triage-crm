import { AlertTriangle, Check, Copy, RotateCcw } from 'lucide-react';
import type { Item } from '@triage/shared';

interface ConflictCardProps {
  item: Item;
  onResolve: (resolution: 'keep_server' | 'apply_mine' | 'keep_both') => void;
}

export function ConflictCard({ item, onResolve }: ConflictCardProps) {
  const details = item.conflictDetails;
  const serverText = String(
    details?.serverSnapshot?.['bodyMd'] ??
      details?.serverSnapshot?.['title'] ??
      'Deleted on server'
  );
  const localText = String(
    details?.localPatch?.['bodyMd'] ??
      details?.localPatch?.['title'] ??
      JSON.stringify(details?.localPatch ?? {})
  );

  return (
    <div
      className="rounded-[8px] p-4 space-y-3"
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
          <div className="text-[11px] font-mono-num mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
            {details?.reason === 'edit_vs_delete' ? 'Edit vs delete' : 'Version mismatch'} ·
            server v{details?.serverVersion ?? 1} vs base v{details?.baseVersion ?? 0}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
        <div
          className="rounded-[6px] p-3 space-y-1"
          style={{ backgroundColor: 'var(--t-surface)' }}
        >
          <div className="font-mono-num text-[11px]" style={{ color: 'var(--t-ink-3)' }}>
            Server snapshot (preserved)
          </div>
          <p className="leading-relaxed m-0 whitespace-pre-wrap" style={{ color: 'var(--t-ink-2)' }}>
            {serverText}
          </p>
        </div>

        <div
          className="rounded-[6px] p-3 space-y-1"
          style={{ backgroundColor: 'var(--t-surface)', borderLeft: '2px solid var(--t-ink-2)' }}
        >
          <div className="font-mono-num text-[11px]" style={{ color: 'var(--t-ink-1)' }}>
            Local offline patch
          </div>
          <p className="leading-relaxed m-0 whitespace-pre-wrap" style={{ color: 'var(--t-ink-1)' }}>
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
          <span>Apply mine</span>
        </button>

        <button
          type="button"
          onClick={() => onResolve('keep_server')}
          className="h-7 px-3 rounded-[6px] flex items-center gap-1.5 text-xs row-hover cursor-pointer"
          style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
        >
          <RotateCcw size={13} strokeWidth={1.5} />
          <span>Keep server</span>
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
