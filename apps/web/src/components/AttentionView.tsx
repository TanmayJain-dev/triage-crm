import { CheckCircle2, Circle, Sparkles } from 'lucide-react';
import type { Bucket, Item } from '@triage/shared';
import { ConflictCard } from './ConflictCard.tsx';

interface AttentionViewProps {
  items: Item[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onToggleDone: (item: Item) => void;
  onResolveConflict: (
    conflictItem: Item,
    resolution: 'keep_server' | 'apply_mine' | 'keep_both'
  ) => void;
  onSimulateConflict: () => void;
}

function dotColor(bucket: Bucket): string {
  if (bucket === 'academic') return 'var(--t-dot-acad)';
  if (bucket === 'project') return 'var(--t-dot-eng)';
  if (bucket === 'career') return 'var(--t-dot-career)';
  return 'var(--t-dot-notice)';
}

function formatDue(iso: string | null): string {
  if (!iso) return 'No date';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'No date';
  return d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
}

export function AttentionView({
  items,
  selectedId,
  onSelect,
  onToggleDone,
  onResolveConflict,
  onSimulateConflict,
}: AttentionViewProps) {
  const activeItems = items.filter((i) => !i.deletedAt && i.status !== 'archived');
  const conflicts = activeItems.filter((i) => i.kind === 'conflict_review' && i.status !== 'done');
  const nowGroup = activeItems.filter(
    (i) => i.kind !== 'conflict_review' && (i.status === 'inbox' || i.priority === 3) && i.status !== 'done'
  );
  const weekGroup = activeItems.filter(
    (i) =>
      i.kind !== 'conflict_review' &&
      i.status !== 'inbox' &&
      i.priority < 3 &&
      i.status !== 'done'
  );
  const completedGroup = activeItems.filter((i) => i.status === 'done');

  const sections = [
    { label: 'Now', rows: nowGroup },
    { label: 'This week', rows: weekGroup },
    { label: 'Completed', rows: completedGroup },
  ];

  return (
    <div className="px-6 py-4 space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div className="text-xs" style={{ color: 'var(--t-ink-3)' }}>
          {conflicts.length > 0
            ? `${conflicts.length} sync conflict waiting for explicit resolution`
            : 'Zero unresolved sync conflicts'}
        </div>
        <button
          type="button"
          onClick={onSimulateConflict}
          className="h-7 px-2.5 rounded-[7px] flex items-center gap-1.5 text-xs ease-triage transition-colors cursor-pointer"
          style={{
            border: '1px solid var(--t-line-strong)',
            background: 'var(--t-surface)',
            color: 'var(--t-ink-2)',
            boxShadow: 'var(--t-specular)',
          }}
        >
          <Sparkles size={12} strokeWidth={1.5} style={{ color: 'var(--t-accent)' }} />
          <span>Simulate offline conflict</span>
        </button>
      </div>

      {conflicts.length > 0 && (
        <section className="space-y-3">
          <div className="text-xs font-medium px-1" style={{ color: 'var(--t-accent-text)' }}>
            Conflict review
          </div>
          <div className="space-y-3">
            {conflicts.map((conflict) => (
              <ConflictCard
                key={conflict.id}
                item={conflict}
                onResolve={(resolution) => onResolveConflict(conflict, resolution)}
              />
            ))}
          </div>
        </section>
      )}

      {sections.map((section) => {
        if (section.rows.length === 0) return null;
        return (
          <section key={section.label} className="space-y-1">
            <div className="text-xs font-medium px-2 pb-2" style={{ color: 'var(--t-ink-3)' }}>
              {section.label}
            </div>
            <div style={{ borderTop: '1px solid var(--t-line)' }}>
              {section.rows.map((item) => {
                const selected = item.id === selectedId;
                const isDone = item.status === 'done';
                return (
                  <div
                    key={item.id}
                    onClick={() => onSelect(item.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelect(item.id);
                      }
                    }}
                    className="w-full px-2 py-3 rounded-[6px] flex items-center justify-between gap-4 text-left ease-triage transition-colors cursor-pointer"
                    style={{
                      borderBottom: '1px solid var(--t-line)',
                      backgroundColor: selected ? 'var(--t-row-active)' : 'transparent',
                    }}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleDone(item);
                        }}
                        className="mt-0.5 shrink-0 cursor-pointer"
                        style={{ color: isDone ? 'var(--t-ok)' : 'var(--t-ink-3)' }}
                        aria-label={isDone ? 'Mark not done' : 'Mark done'}
                      >
                        {isDone ? (
                          <CheckCircle2 size={16} strokeWidth={1.5} />
                        ) : (
                          <Circle size={16} strokeWidth={1.5} />
                        )}
                      </button>

                      <span
                        className="mt-2 w-2 h-2 rounded-full shrink-0"
                        style={{ background: dotColor(item.bucket) }}
                      />

                      <div className="min-w-0">
                        <div
                          className="text-[13px] font-medium truncate"
                          style={{
                            textDecoration: isDone ? 'line-through' : 'none',
                            opacity: isDone ? 0.65 : 1,
                          }}
                        >
                          {item.title}
                        </div>
                        <div className="text-xs truncate mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
                          {item.bodyMd || 'No description'}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                        {item.kind.replace('_', ' ')}
                      </span>
                      <span
                        className="text-xs font-mono-num w-16 text-right"
                        style={{ color: 'var(--t-ink-2)' }}
                      >
                        {formatDue(item.dueAt)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
