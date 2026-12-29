import { motion } from 'motion/react';
import {
  AlertTriangle,
  Check,
  Copy,
  Loader2,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { isCanvasNote, parseCanvasSnapshot } from '@triage/shared';
import type { Item } from '@triage/shared';
import { SNAP_SPRING, TRIAGE_EASE } from '../lib/motion.ts';

export type ConflictResolution = 'keep_server' | 'apply_mine' | 'keep_both';

export interface ConflictCardState {
  status: 'pending' | 'resolved' | 'error';
  action: ConflictResolution;
  error?: string;
}

interface ConflictCardProps {
  item: Item;
  state?: ConflictCardState;
  onResolve: (resolution: ConflictResolution) => void;
}

function summarizeSnapshotSide(
  record: Record<string, unknown> | null | undefined,
  fallback: string
): string {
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

export function ConflictCard({ item, state, onResolve }: ConflictCardProps) {
  const details = item.conflictDetails;
  const serverText = summarizeSnapshotSide(details?.serverSnapshot, 'Removed on another device');
  const localText = summarizeSnapshotSide(details?.localPatch, 'Local change');
  const isLocked = state?.status === 'pending' || state?.status === 'resolved';
  const isError = state?.status === 'error';

  const renderBtnContent = (
    action: ConflictResolution,
    idleIcon: React.ReactNode,
    idleLabel: string,
    activeLabel: string
  ) => {
    if (state?.status === 'pending' && state.action === action) {
      return (
        <>
          <Loader2 size={13} strokeWidth={1.75} className="animate-spin" />
          <span>{activeLabel}</span>
        </>
      );
    }
    if (state?.status === 'resolved' && state.action === action) {
      return (
        <>
          <Check size={13} strokeWidth={2} />
          <span>Done</span>
        </>
      );
    }
    return (
      <>
        {idleIcon}
        <span>{idleLabel}</span>
      </>
    );
  };

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8, scale: 0.99 }}
      animate={
        isError
          ? { opacity: 1, y: 0, scale: 1, x: [0, -5, 5, -3, 0] }
          : state?.status === 'resolved'
            ? { opacity: 0.55, y: 0, scale: 0.985, x: 0 }
            : { opacity: 1, y: 0, scale: 1, x: 0 }
      }
      exit={{
        opacity: 0,
        scale: 0.97,
        y: -8,
        transition: { duration: 0.18, ease: TRIAGE_EASE },
      }}
      transition={isError ? { duration: 0.28, ease: TRIAGE_EASE } : SNAP_SPRING}
      className="rounded-[8px] p-4 space-y-3 specular-top"
      style={{
        backgroundColor: 'var(--t-elevated)',
        border: `1px solid ${isError ? 'var(--t-danger)' : 'var(--t-line-strong)'}`,
      }}
    >
      <div className="flex items-start gap-2.5">
        {state?.status === 'resolved' ? (
          <Check
            size={15}
            strokeWidth={2}
            className="mt-0.5 shrink-0"
            style={{ color: 'var(--t-ok)' }}
          />
        ) : isError ? (
          <XCircle
            size={15}
            strokeWidth={1.75}
            className="mt-0.5 shrink-0"
            style={{ color: 'var(--t-danger)' }}
          />
        ) : (
          <AlertTriangle
            size={15}
            strokeWidth={1.5}
            className="mt-0.5 shrink-0"
            style={{ color: 'var(--t-warn)' }}
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium">{item.title}</div>
          <div className="text-xs mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
            {state?.status === 'resolved'
              ? 'Resolved — syncing latest state'
              : state?.status === 'pending'
                ? 'Saving your choice…'
                : details?.reason === 'edit_vs_delete'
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

      {isError && state?.error && (
        <div
          role="alert"
          className="rounded-[6px] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{
            backgroundColor: 'var(--t-surface)',
            border: '1px solid var(--t-danger)',
            color: 'var(--t-danger)',
          }}
        >
          <span>{state.error}</span>
          <button
            type="button"
            onClick={() => onResolve(state.action)}
            className="h-6 px-2.5 rounded-[5px] text-[11px] font-medium cursor-pointer"
            style={{ backgroundColor: 'var(--t-danger)', color: 'var(--t-danger-fg)' }}
          >
            Retry
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          disabled={isLocked}
          onClick={() => onResolve('apply_mine')}
          className="h-7 px-3 rounded-[6px] flex items-center gap-1.5 text-xs font-medium cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ease-triage transition-opacity"
          style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
        >
          {renderBtnContent(
            'apply_mine',
            <Check size={13} strokeWidth={1.75} />,
            'Keep mine',
            'Saving…'
          )}
        </button>

        <button
          type="button"
          disabled={isLocked}
          onClick={() => onResolve('keep_server')}
          className="h-7 px-3 rounded-[6px] flex items-center gap-1.5 text-xs row-hover cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ease-triage transition-opacity"
          style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
        >
          {renderBtnContent(
            'keep_server',
            <RotateCcw size={13} strokeWidth={1.5} />,
            'Keep other',
            'Saving…'
          )}
        </button>

        <button
          type="button"
          disabled={isLocked}
          onClick={() => onResolve('keep_both')}
          className="h-7 px-3 rounded-[6px] flex items-center gap-1.5 text-xs row-hover cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ease-triage transition-opacity"
          style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)' }}
        >
          {renderBtnContent(
            'keep_both',
            <Copy size={13} strokeWidth={1.5} />,
            'Keep both',
            'Saving…'
          )}
        </button>
      </div>
    </motion.div>
  );
}
