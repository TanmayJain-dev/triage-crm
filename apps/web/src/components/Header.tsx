import { Plus, RefreshCw, Sparkles, Wifi, WifiOff } from 'lucide-react';
import type { NavView } from './Sidebar.tsx';

interface HeaderProps {
  view: NavView;
  itemCount: number;
  attentionCount: number;
  unsyncedCount: number;
  isOnline: boolean;
  isSyncing: boolean;
  onSyncNow: () => void;
  onOpenCapture: () => void;
  onOpenAiConsole: () => void;
  onGoAttention: () => void;
}

function getDynamicTimelineHeader() {
  const now = new Date();
  const title = now.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const startOfYear = new Date(now.getFullYear(), 0, 1);
  const week = Math.ceil(((now.getTime() - startOfYear.getTime()) / 86_400_000 + startOfYear.getDay() + 1) / 7);
  return { title, subtitle: `Week ${week}` };
}

const VIEW_HEADERS: Record<NavView, { title: string; subtitle: string }> = {
  timeline: getDynamicTimelineHeader(),
  attention: { title: 'Attention queue', subtitle: 'Conflicts, circulars, and active items' },
  notes: { title: 'Notes & PDF', subtitle: '1-way export to ObsidianVault/Triage' },
  projects: { title: 'Projects', subtitle: 'GitHub · Vercel · TJStats' },
};

export function Header({
  view,
  itemCount,
  attentionCount,
  unsyncedCount,
  isOnline,
  isSyncing,
  onSyncNow,
  onOpenCapture,
  onOpenAiConsole,
  onGoAttention,
}: HeaderProps) {
  const meta = VIEW_HEADERS[view];

  return (
    <header
      className="h-14 shrink-0 glass-header px-5 md:px-6 flex items-center justify-between gap-4"
      style={{ borderBottom: '1px solid var(--t-line)' }}
    >
      <div className="flex items-center gap-3 min-w-0 overflow-hidden">
        <h1 className="text-[16px] font-medium tracking-[-0.01em] whitespace-nowrap shrink-0">{meta.title}</h1>
        <span
          className="hidden xl:inline text-xs font-mono-num min-w-0 truncate"
          style={{ color: 'var(--t-ink-3)' }}
        >
          {view === 'attention' ? `${itemCount} items across buckets` : meta.subtitle}
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onSyncNow}
          disabled={isSyncing}
          className="h-8 px-2.5 rounded-[8px] flex items-center gap-1.5 text-xs font-mono-num ease-triage transition-colors cursor-pointer"
          style={{
            border: '1px solid var(--t-line-strong)',
            background: 'var(--t-surface)',
            color: unsyncedCount > 0 ? 'var(--t-accent-text)' : 'var(--t-ink-2)',
            boxShadow: 'var(--t-specular)',
          }}
          title="Flush outbox and pull delta changes"
        >
          {isOnline ? (
            <Wifi size={13} strokeWidth={1.5} style={{ color: 'var(--t-ok)' }} />
          ) : (
            <WifiOff size={13} strokeWidth={1.5} style={{ color: 'var(--t-warn)' }} />
          )}
          <RefreshCw size={13} strokeWidth={1.5} className={isSyncing ? 'animate-spin' : ''} />
          <span className="hidden sm:inline">
            {unsyncedCount > 0 ? `${unsyncedCount} unsynced` : 'Synced'}
          </span>
        </button>

        {attentionCount > 0 && (
          <button
            type="button"
            onClick={onGoAttention}
            className="hidden lg:flex h-8 px-3 rounded-[8px] items-center gap-1.5 text-xs font-medium ease-triage transition-colors cursor-pointer"
            style={{
              border: '1px solid var(--t-accent-border)',
              background: 'var(--t-accent-soft)',
              color: 'var(--t-accent-text)',
              boxShadow: 'var(--t-specular)',
            }}
          >
            <span>Attention · {attentionCount}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenAiConsole}
          className="h-8 px-3 rounded-[8px] flex items-center gap-1.5 text-xs font-medium ease-triage transition-colors cursor-pointer"
          style={{
            border: '1px solid var(--t-line-strong)',
            background: 'var(--t-surface)',
            color: 'var(--t-ink-2)',
            boxShadow: 'var(--t-specular)',
          }}
        >
          <Sparkles size={13} strokeWidth={1.5} style={{ color: 'var(--t-accent)' }} />
          <span className="hidden sm:inline">AI propose</span>
        </button>

        <button
          type="button"
          onClick={onOpenCapture}
          className="h-8 px-3.5 rounded-[8px] flex items-center gap-1.5 text-xs font-medium ease-triage transition-opacity hover:opacity-90 cursor-pointer"
          style={{
            backgroundColor: 'var(--t-primary-bg)',
            color: 'var(--t-primary-fg)',
            boxShadow: 'var(--t-specular)',
          }}
        >
          <Plus size={14} strokeWidth={1.75} />
          <span>Capture item</span>
        </button>
      </div>
    </header>
  );
}
