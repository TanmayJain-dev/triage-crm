import { AnimatePresence, motion } from 'motion/react';
import { PanelLeft, PanelRight, Plus, RefreshCw, X } from 'lucide-react';
import type { Bucket } from '@triage/shared';
import type { NavView } from './Sidebar.tsx';
import { VIEW_TRANSITION } from '../lib/motion.ts';

interface HeaderProps {
  view: NavView;
  bucketFilter: 'all' | Bucket;
  viewSubtitle: string;
  unsyncedCount: number;
  isOnline: boolean;
  isSyncing: boolean;
  inspectorOpen: boolean;
  onClearBucket: () => void;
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
  academics: 'Academics',
};

const BUCKET_LABELS: Record<Bucket, string> = {
  academic: 'Academics',
  project: 'Engineering',
  career: 'Career',
  notice: 'Notices',
  stash: 'Stash',
  personal: 'Personal',
};

export function Header({
  view,
  bucketFilter,
  viewSubtitle,
  unsyncedCount,
  isOnline,
  isSyncing,
  inspectorOpen,
  onClearBucket,
  onToggleSidebar,
  onToggleInspector,
  onSyncNow,
  onOpenCapture,
}: HeaderProps) {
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

        <h1 className="text-[15px] font-semibold tracking-[-0.02em] truncate">
          {VIEW_LABELS[view]}
        </h1>

        <span
          className="hidden sm:inline text-xs font-mono-num shrink-0"
          style={{ color: 'var(--t-ink-3)' }}
        >
          {viewSubtitle}
        </span>

        {bucketFilter !== 'all' && (view === 'today' || view === 'roadmap' || view === 'attention') && (
          <button
            type="button"
            onClick={onClearBucket}
            className="h-6 px-2 rounded-full flex items-center gap-1 text-[11px] row-hover cursor-pointer"
            style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)' }}
            title="Clear bucket filter"
          >
            <span>{BUCKET_LABELS[bucketFilter]}</span>
            <X size={11} strokeWidth={1.5} />
          </button>
        )}
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onSyncNow}
          disabled={isSyncing}
          className="h-7 px-2 rounded-[6px] flex items-center gap-1.5 text-xs font-mono-num row-hover ease-triage transition-colors cursor-pointer"
          style={{ color: unsyncedCount > 0 ? 'var(--t-warn)' : 'var(--t-ink-3)' }}
          title={isOnline ? 'Sync now' : 'Offline — changes will sync when reconnected'}
        >
          <RefreshCw size={13} strokeWidth={1.5} className={isSyncing ? 'animate-spin' : ''} />
          <span className="hidden sm:inline overflow-hidden">
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={!isOnline ? 'offline' : isSyncing ? 'syncing' : unsyncedCount > 0 ? `pending-${unsyncedCount}` : 'ok'}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={VIEW_TRANSITION}
                className="inline-block"
              >
                {!isOnline
                  ? 'Offline'
                  : isSyncing && unsyncedCount > 0
                    ? 'Saving…'
                    : unsyncedCount > 0
                      ? `${unsyncedCount} pending`
                      : 'Up to date'}
              </motion.span>
            </AnimatePresence>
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
            aria-label="Toggle details"
            title="Toggle details (I)"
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
