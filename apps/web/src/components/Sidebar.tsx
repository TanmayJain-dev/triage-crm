import {
  FileText,
  Inbox,
  LayoutGrid,
  ListTree,
  Search,
  Settings,
  Sun,
  Moon,
} from 'lucide-react';
import type { Bucket } from '@triage/shared';

export type NavView = 'timeline' | 'attention' | 'notes' | 'projects';

interface SidebarProps {
  view: NavView;
  bucketFilter: 'all' | Bucket;
  theme: 'obsidian' | 'paper';
  mode: 'live' | 'demo' | 'offline';
  lastSeq: number;
  unsyncedCount: number;
  attentionCount: number;
  projectCount: number;
  bucketCounts: Record<'all' | 'academic' | 'project' | 'career' | 'notice', number>;
  onChangeView: (view: NavView) => void;
  onFilterBucket: (bucket: 'all' | Bucket) => void;
  onToggleTheme: () => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
}

export function Sidebar({
  view,
  bucketFilter,
  theme,
  mode,
  lastSeq,
  unsyncedCount,
  attentionCount,
  projectCount,
  bucketCounts,
  onChangeView,
  onFilterBucket,
  onToggleTheme,
  onOpenSearch,
  onOpenSettings,
}: SidebarProps) {
  const navItems: Array<{
    id: NavView;
    label: string;
    icon: typeof ListTree;
    badge?: number;
    accentBadge?: boolean;
  }> = [
    { id: 'timeline', label: 'Timeline', icon: ListTree },
    {
      id: 'attention',
      label: 'Attention',
      icon: Inbox,
      badge: attentionCount,
      accentBadge: attentionCount > 0,
    },
    { id: 'notes', label: 'Notes & PDF', icon: FileText },
    { id: 'projects', label: 'Projects', icon: LayoutGrid, badge: projectCount },
  ];

  const bucketItems: Array<{ id: 'all' | Bucket; label: string; dot: string; count: number }> = [
    { id: 'all', label: 'All items', dot: 'var(--t-ink-2)', count: bucketCounts.all },
    { id: 'academic', label: 'Academics', dot: 'var(--t-dot-acad)', count: bucketCounts.academic },
    { id: 'project', label: 'Engineering', dot: 'var(--t-dot-eng)', count: bucketCounts.project },
    { id: 'career', label: 'Career', dot: 'var(--t-dot-career)', count: bucketCounts.career },
    { id: 'notice', label: 'Notices', dot: 'var(--t-dot-notice)', count: bucketCounts.notice },
  ];

  return (
    <aside
      className="hidden md:flex w-[232px] shrink-0 glass-rail flex-col justify-between p-4 select-none"
      style={{ borderRight: '1px solid var(--t-line)' }}
    >
      <div className="space-y-6">
        <div className="flex items-center justify-between px-2">
          <div className="flex items-center gap-2">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M2 3.5H14M2 8H10.5M2 12.5H7"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
              <circle cx="13" cy="12" r="2" fill="var(--t-accent)" />
            </svg>
            <span className="text-[15px] font-medium tracking-[-0.015em]">Triage</span>
          </div>
          <span className="text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
            {mode === 'live' ? 'Synced' : mode === 'offline' ? 'Offline' : 'Demo'}
          </span>
        </div>

        <button
          type="button"
          onClick={onOpenSearch}
          className="w-full h-8 px-2.5 rounded-[8px] flex items-center justify-between text-xs ease-triage transition-colors cursor-pointer"
          style={{
            background: 'var(--t-surface)',
            border: '1px solid var(--t-line-strong)',
            color: 'var(--t-ink-3)',
            boxShadow: 'var(--t-specular)',
          }}
        >
          <span className="flex items-center gap-2">
            <Search size={14} strokeWidth={1.5} />
            <span>Search or ask</span>
          </span>
          <span className="font-mono-num">Ctrl K</span>
        </button>

        <nav className="space-y-1" aria-label="Workspace navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onChangeView(item.id)}
                className="w-full h-8 px-2.5 rounded-[8px] flex items-center justify-between text-[13px] ease-triage transition-colors cursor-pointer"
                style={{
                  background: active ? 'var(--t-surface)' : 'transparent',
                  color: active ? 'var(--t-ink-1)' : 'var(--t-ink-2)',
                  border: active ? '1px solid var(--t-line-strong)' : '1px solid transparent',
                  boxShadow: active ? 'var(--t-specular)' : 'none',
                }}
              >
                <span className="flex items-center gap-2.5">
                  <Icon size={15} strokeWidth={1.5} />
                  <span>{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span
                    className="text-xs font-mono-num"
                    style={{ color: item.accentBadge ? 'var(--t-accent-text)' : 'var(--t-ink-3)' }}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="space-y-1.5">
          <div className="px-2.5 text-xs font-medium" style={{ color: 'var(--t-ink-3)' }}>
            Buckets
          </div>
          <div className="space-y-0.5">
            {bucketItems.map((b) => {
              const active = bucketFilter === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => onFilterBucket(b.id)}
                  className="w-full h-8 px-2.5 rounded-[8px] flex items-center justify-between text-[13px] ease-triage transition-colors cursor-pointer"
                  style={{
                    background: active ? 'var(--t-row-active)' : 'transparent',
                    color: active ? 'var(--t-ink-1)' : 'var(--t-ink-2)',
                  }}
                >
                  <span className="flex items-center gap-2.5">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ background: b.dot }}
                    />
                    <span>{b.label}</span>
                  </span>
                  <span className="text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                    {b.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div
        className="pt-4 space-y-3 text-xs"
        style={{ borderTop: '1px solid var(--t-line)', color: 'var(--t-ink-3)' }}
      >
        <div className="space-y-1.5 px-1">
          <div className="flex items-center justify-between">
            <span>Sync cursor</span>
            <span className="font-mono-num" style={{ color: 'var(--t-ink-2)' }}>
              seq {lastSeq}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Outbox queue</span>
            <span
              className="font-mono-num"
              style={{ color: unsyncedCount > 0 ? 'var(--t-accent-text)' : 'var(--t-ok)' }}
            >
              {unsyncedCount} unsynced
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleTheme}
            className="flex-1 h-8 px-2.5 rounded-[8px] flex items-center justify-center gap-1.5 text-xs ease-triage transition-colors cursor-pointer"
            style={{
              background: 'var(--t-surface)',
              border: '1px solid var(--t-line-strong)',
              color: 'var(--t-ink-2)',
              boxShadow: 'var(--t-specular)',
            }}
            aria-label="Toggle theme"
          >
            {theme === 'obsidian' ? <Sun size={14} strokeWidth={1.5} /> : <Moon size={14} strokeWidth={1.5} />}
            <span>{theme === 'obsidian' ? 'Paper' : 'Obsidian'}</span>
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="h-8 w-8 rounded-[8px] flex items-center justify-center ease-triage transition-colors cursor-pointer"
            style={{
              background: 'var(--t-surface)',
              border: '1px solid var(--t-line-strong)',
              color: 'var(--t-ink-2)',
              boxShadow: 'var(--t-specular)',
            }}
            aria-label="Open settings"
          >
            <Settings size={14} strokeWidth={1.5} />
          </button>
        </div>
      </div>
    </aside>
  );
}
