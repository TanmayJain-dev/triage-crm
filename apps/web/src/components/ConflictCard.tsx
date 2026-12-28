import { AlertTriangle, Check, Copy, RotateCcw } from 'lucide-react';
import type { Item } from '@triage/shared';

interface ConflictCardProps {
  item: Item;
  onResolve: (resolution: 'keep_server' | 'apply_mine' | 'keep_both') => void;
}

export function ConflictCard({ item, onResolve }: ConflictCardProps) {
  const details = item.conflictDetails;
  const serverText =
    String(details?.serverSnapshot?.['bodyMd'] ?? details?.serverSnapshot?.['title'] ?? 'Deleted on server');
  const localText =
    String(details?.localPatch?.['bodyMd'] ?? details?.localPatch?.['title'] ?? JSON.stringify(details?.localPatch ?? {}));

  return (
    <div
      className="rounded-[10px] p-4 space-y-3"
      style={{
        background: 'var(--t-accent-soft)',
        border: '1px solid var(--t-accent-border)',
        boxShadow: 'var(--t-specular)',
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <AlertTriangle
            size={16}
            strokeWidth={1.5}
            className="mt-0.5 shrink-0"
            style={{ color: 'var(--t-accent-text)' }}
          />
          <div className="min-w-0">
            <div className="text-[13px] font-medium">{item.title}</div>
            <div className="text-xs font-mono-num mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
              {details?.reason === 'edit_vs_delete' ? 'Edit vs delete' : 'Version mismatch'} ·
              server v{details?.serverVersion ?? 1} vs base v{details?.baseVersion ?? 0}
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
        <div
          className="rounded-[8px] p-3 space-y-1"
          style={{ background: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
        >
          <div className="font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
            Server snapshot (preserved)
          </div>
          <p className="leading-relaxed m-0" style={{ color: 'var(--t-ink-2)' }}>
            {serverText}
          </p>
        </div>
        <div
          className="rounded-[8px] p-3 space-y-1"
          style={{ background: 'var(--t-surface)', border: '1px solid var(--t-accent-border)' }}
        >
          <div className="font-mono-num" style={{ color: 'var(--t-accent-text)' }}>
            Local offline patch
          </div>
          <p className="leading-relaxed m-0" style={{ color: 'var(--t-ink-1)' }}>
            {localText}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          onClick={() => onResolve('keep_server')}
          className="h-8 px-3 rounded-[8px] flex items-center gap-1.5 text-xs font-medium ease-triage transition-colors cursor-pointer"
          style={{
            border: '1px solid var(--t-line-strong)',
            background: 'var(--t-surface)',
            color: 'var(--t-ink-1)',
          }}
        >
          <RotateCcw size={13} strokeWidth={1.5} />
          <span>Keep server</span>
        </button>

        <button
          type="button"
          onClick={() => onResolve('apply_mine')}
          className="h-8 px-3 rounded-[8px] flex items-center gap-1.5 text-xs font-medium ease-triage transition-opacity hover:opacity-90 cursor-pointer"
          style={{
            backgroundColor: 'var(--t-accent)',
            color: 'var(--t-accent-ink)',
            boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.28)',
          }}
        >
          <Check size={13} strokeWidth={1.75} />
          <span>Apply mine</span>
        </button>

        <button
          type="button"
          onClick={() => onResolve('keep_both')}
          className="h-8 px-3 rounded-[8px] flex items-center gap-1.5 text-xs font-medium ease-triage transition-colors cursor-pointer"
          style={{
            border: '1px solid var(--t-line-strong)',
            background: 'var(--t-surface)',
            color: 'var(--t-ink-2)',
          }}
        >
          <Copy size={13} strokeWidth={1.5} />
          <span>Keep both</span>
        </button>
      </div>
    </div>
  );
}
