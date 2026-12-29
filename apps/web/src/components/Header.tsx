import { PanelLeft, PanelRight, Plus, RefreshCw } from 'lucide-react';
import type { NavView } from './Sidebar.tsx';

interface HeaderProps {
  view: NavView;
  itemCount: number;
  unsyncedCount: number;
  isOnline: boolean;
  isSyncing: boolean;
  inspectorOpen: boolean;
  onToggleSidebar: () => void;
  onToggleInspector: () => void;
  onSyncNow: () => void;
  onOpenCapture: () => void;
}

const VIEW_LABELS: Record<NavView, string> = {
  today: 'Today',
  roadmap: 'Roadmap',
  attention: 'Attention',
  notes: 'Notes',
  canvas: 'Canvas',
  projects: 'Projects',
};

export function Header({
  view,
  itemCount,
  unsyncedCount,
  isOnline,
  isSyncing,
  inspectorOpen,
  onToggleSidebar,
  onToggleInspector,
  onSyncNow,
  onOpenCapture,
}: HeaderProps) {
  const todayFormatted = new Date().toLocaleDateString('en-IN', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });

  return (
    <header
      className="h-12 shrink-0 px-4 md:px-6 flex items-center justify-between gap-3"
      style={{
        backgroundColor: 'var(--t-bg)',
        borderBottom: '1px solid var(--t-line)',
      }}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          className="h-7 w-7 rounded-[6px] flex items-center justify-center row-hover ease-triage transition-colors cursor-pointer"
          style={{ color: 'var(--t-ink-2)' }}
          aria-label="Toggle sidebar"
          title="Toggle sidebar"
        >
          <PanelLeft size={15} strokeWidth={1.5} />
        </button>

        <h1 className="text-[15px] font-medium tracking-[-0.01em] truncate">
          {VIEW_LABELS[view]}
        </h1>

        <span
          className="hidden sm:inline text-xs font-mono-num shrink-0"
          style={{ color: 'var(--t-ink-3)' }}
        >
          {view === 'today' ? todayFormatted : `${itemCount} active`}
        </span>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onSyncNow}
          disabled={isSyncing}
          className="h-7 px-2 rounded-[6px] flex items-center gap-1.5 text-xs font-mono-num row-hover ease-triage transition-colors cursor-pointer"
          style={{ color: unsyncedCount > 0 ? 'var(--t-warn)' : 'var(--t-ink-3)' }}
          title={isOnline ? 'Sync now' : 'Offline — edits queued in strict outbox'}
        >
          <RefreshCw size={13} strokeWidth={1.5} className={isSyncing ? 'animate-spin' : ''} />
          <span className="hidden sm:inline">
            {!isOnline
              ? 'Offline'
              : unsyncedCount > 0
                ? `${unsyncedCount} unsynced`
                : 'Synced'}
          </span>
        </button>

        {(view === 'today' || view === 'roadmap' || view === 'attention') && (
          <button
            type="button"
            onClick={onToggleInspector}
            className="h-7 w-7 rounded-[6px] flex items-center justify-center row-hover ease-triage transition-colors cursor-pointer"
            style={{
              color: inspectorOpen ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
              backgroundColor: inspectorOpen ? 'var(--t-active)' : 'transparent',
            }}
            aria-label="Toggle inspector"
            title="Toggle inspector (I)"
          >
            <PanelRight size={15} strokeWidth={1.5} />
          </button>
        )}

        <button
          type="button"
          onClick={onOpenCapture}
          className="h-7 px-3 rounded-[7px] flex items-center gap-1.5 text-xs font-medium ease-triage transition-opacity hover:opacity-90 cursor-pointer"
          style={{
            backgroundColor: 'var(--t-primary-bg)',
            color: 'var(--t-primary-fg)',
          }}
        >
          <Plus size={14} strokeWidth={1.75} />
          <span>Capture</span>
        </button>
      </div>
    </header>
  );
}
