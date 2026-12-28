import { useEffect, useState } from 'react';
import { Check, FileText, Sparkles, Trash2 } from 'lucide-react';
import { ITEM_STATUSES } from '@triage/shared';
import type { Item, ItemStatus } from '@triage/shared';

interface InspectorPaneProps {
  item: Item | null;
  onUpdateItem: (item: Item, patch: Partial<Item>) => void;
  onDeleteItem: (item: Item) => void;
  onReviewWithAi: (item: Item) => void;
  onOpenNotes: () => void;
}

export function InspectorPane({
  item,
  onUpdateItem,
  onDeleteItem,
  onReviewWithAi,
  onOpenNotes,
}: InspectorPaneProps) {
  const [title, setTitle] = useState(item?.title ?? '');
  const [bodyMd, setBodyMd] = useState(item?.bodyMd ?? '');

  useEffect(() => {
    setTitle(item?.title ?? '');
    setBodyMd(item?.bodyMd ?? '');
  }, [item?.id, item?.version]);

  if (!item) {
    return (
      <aside
        className="hidden lg:flex w-[316px] shrink-0 glass-inspector flex-col p-6 text-xs"
        style={{ borderLeft: '1px solid var(--t-line-strong)', color: 'var(--t-ink-3)' }}
      >
        Select an item from Timeline or Attention to inspect or edit it.
      </aside>
    );
  }

  const priorityLabel =
    item.priority === 3 ? 'High' : item.priority === 2 ? 'Normal' : item.priority === 1 ? 'Low' : 'Backlog';

  return (
    <aside
      className="hidden lg:flex w-[316px] shrink-0 glass-inspector flex-col overflow-y-auto subtle-scroll p-6 space-y-5"
      style={{ borderLeft: '1px solid var(--t-line-strong)' }}
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between text-xs font-mono-num">
          <span
            className="px-2 py-0.5 rounded-[5px] flex items-center gap-1.5"
            style={{
              background: 'var(--t-accent-soft)',
              border: '1px solid var(--t-accent-border)',
              color: 'var(--t-accent-text)',
              boxShadow: 'var(--t-specular)',
            }}
          >
            <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--t-accent)' }} />
            <span>{item.kind.replace('_', ' ')}</span>
          </span>
          <span style={{ color: 'var(--t-ink-3)' }}>
            {priorityLabel} · v{item.version}
          </span>
        </div>

        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => {
            if (title.trim() && title.trim() !== item.title) {
              onUpdateItem(item, { title: title.trim() });
            }
          }}
          className="w-full bg-transparent text-[16px] font-medium leading-snug tracking-[-0.01em] focus:outline-none"
          style={{ color: 'var(--t-ink-1)' }}
          aria-label="Edit item title"
        />

        <textarea
          value={bodyMd}
          onChange={(e) => setBodyMd(e.target.value)}
          onBlur={() => {
            if (bodyMd !== item.bodyMd) {
              onUpdateItem(item, { bodyMd });
            }
          }}
          rows={4}
          className="w-full rounded-[8px] p-2.5 text-[13px] leading-relaxed resize-y focus:outline-none"
          style={{
            background: 'var(--t-surface)',
            border: '1px solid var(--t-line)',
            color: 'var(--t-ink-2)',
          }}
          aria-label="Edit item notes"
        />
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onReviewWithAi(item)}
          className="flex-1 h-8 rounded-[8px] flex items-center justify-center gap-1.5 text-xs font-medium ease-triage transition-opacity hover:opacity-90 cursor-pointer"
          style={{
            backgroundColor: 'var(--t-accent)',
            color: 'var(--t-accent-ink)',
            boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.28)',
          }}
        >
          <Sparkles size={13} strokeWidth={1.5} />
          <span>Review with AI</span>
        </button>

        <button
          type="button"
          onClick={onOpenNotes}
          className="h-8 px-3 rounded-[8px] flex items-center gap-1.5 text-xs ease-triage transition-colors cursor-pointer"
          style={{
            border: '1px solid var(--t-line-strong)',
            background: 'var(--t-surface)',
            color: 'var(--t-ink-2)',
            boxShadow: 'var(--t-specular)',
          }}
        >
          <FileText size={13} strokeWidth={1.5} />
          <span>Notes</span>
        </button>
      </div>

      <div className="space-y-3 pt-4" style={{ borderTop: '1px solid var(--t-line)' }}>
        <div className="text-xs font-medium" style={{ color: 'var(--t-ink-3)' }}>
          Status
        </div>
        <select
          value={item.status}
          onChange={(e) => onUpdateItem(item, { status: e.target.value as ItemStatus })}
          className="w-full h-8 px-2.5 rounded-[8px] text-xs focus:outline-none"
          style={{
            background: 'var(--t-surface)',
            border: '1px solid var(--t-line-strong)',
            color: 'var(--t-ink-1)',
          }}
          aria-label="Item status"
        >
          {ITEM_STATUSES.map((st) => (
            <option key={st} value={st} style={{ background: '#0e0f14', color: '#f4f2ed' }}>
              {st.replace('_', ' ')}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => onUpdateItem(item, { status: item.status === 'done' ? 'todo' : 'done' })}
          className="w-full h-8 px-3 rounded-[8px] flex items-center justify-center gap-1.5 text-xs ease-triage transition-colors cursor-pointer"
          style={{
            border: '1px solid var(--t-line-strong)',
            background: 'var(--t-surface)',
            color: 'var(--t-ink-2)',
          }}
        >
          <Check size={13} strokeWidth={1.5} />
          <span>{item.status === 'done' ? 'Reopen item' : 'Mark completed'}</span>
        </button>
      </div>

      <div className="space-y-2 pt-4 mt-auto" style={{ borderTop: '1px solid var(--t-line)' }}>
        <div className="text-xs font-medium" style={{ color: 'var(--t-ink-3)' }}>
          Metadata
        </div>
        <div className="space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span style={{ color: 'var(--t-ink-3)' }}>Bucket</span>
            <span className="font-mono-num capitalize">{item.bucket}</span>
          </div>
          {item.subjectCode && (
            <div className="flex items-center justify-between gap-2">
              <span style={{ color: 'var(--t-ink-3)' }}>Subject</span>
              <span className="font-mono-num">{item.subjectCode}</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <span style={{ color: 'var(--t-ink-3)' }}>Due</span>
            <span className="font-mono-num">
              {item.dueAt ? new Date(item.dueAt).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' }) : 'None'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span style={{ color: 'var(--t-ink-3)' }}>Updated</span>
            <span className="font-mono-num">
              {new Date(item.updatedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onDeleteItem(item)}
          className="mt-3 w-full h-8 px-3 rounded-[8px] flex items-center justify-center gap-1.5 text-xs ease-triage transition-colors cursor-pointer"
          style={{
            border: '1px solid var(--t-line)',
            color: 'var(--t-danger)',
          }}
        >
          <Trash2 size={13} strokeWidth={1.5} />
          <span>Delete item</span>
        </button>
      </div>
    </aside>
  );
}
