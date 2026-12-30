import { AnimatePresence, motion } from 'motion/react';
import {
  CalendarCheck,
  FileText,
  FolderKanban,
  GanttChart,
  GraduationCap,
  Inbox,
  Moon,
  PenTool,
  Search,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import type { Bucket } from '@triage/shared';
import { SNAP_SPRING, TRIAGE_EASE } from '../lib/motion.ts';

export type NavView = 'today' | 'roadmap' | 'attention' | 'notes' | 'canvas' | 'projects' | 'academics';

interface SidebarProps {
  view: NavView;
  bucketFilter: 'all' | Bucket;
  theme: 'obsidian' | 'paper';
  mode: 'checking' | 'live' | 'demo' | 'offline';
  isOnline: boolean;
  unsyncedCount: number;
  attentionCount: number;
  projectCount: number;
  canvasCount: number;
  bucketCounts: Record<'all' | 'academic' | 'project' | 'career' | 'notice', number>;
  collapsed: boolean;
  mobileDrawerOpen: boolean;
  onCloseMobileDrawer: () => void;
  onChangeView: (view: NavView) => void;
  onFilterBucket: (bucket: 'all' | Bucket) => void;
  onToggleTheme: () => void;
  onOpenCommandPalette: () => void;
  onOpenSettings: () => void;
}

export function Sidebar({
  view,
  bucketFilter,
  theme,
  mode,
  isOnline,
  unsyncedCount,
  attentionCount,
  projectCount,
  canvasCount,
  bucketCounts,
  collapsed,
  mobileDrawerOpen,
  onCloseMobileDrawer,
  onChangeView,
  onFilterBucket,
  onToggleTheme,
  onOpenCommandPalette,
  onOpenSettings,
}: SidebarProps) {
  const navItems: Array<{
    id: NavView;
    label: string;
    icon: typeof CalendarCheck;
    badge?: number;
    accentBadge?: boolean;
  }> = [
    { id: 'today', label: 'Today', icon: CalendarCheck },
    { id: 'roadmap', label: 'Roadmap', icon: GanttChart },
    {
      id: 'attention',
      label: 'Attention',
      icon: Inbox,
      badge: attentionCount > 0 ? attentionCount : undefined,
      accentBadge: attentionCount > 0,
    },
    { id: 'notes', label: 'Notes', icon: FileText },
    { id: 'academics', label: 'Academics', icon: GraduationCap },
    {
      id: 'canvas',
      label: 'Canvas',
      icon: PenTool,
      badge: canvasCount > 0 ? canvasCount : undefined,
    },
    {
      id: 'projects',
      label: 'Projects',
      icon: FolderKanban,
      badge: projectCount > 0 ? projectCount : undefined,
    },
  ];

  const bucketItems: Array<{ id: 'all' | Bucket; label: string; dot: string; count: number }> = [
    { id: 'all', label: 'All', dot: 'var(--t-ink-3)', count: bucketCounts.all },
    { id: 'academic', label: 'Academics', dot: 'var(--t-dot-acad)', count: bucketCounts.academic },
    { id: 'project', label: 'Engineering', dot: 'var(--t-dot-eng)', count: bucketCounts.project },
    { id: 'career', label: 'Career', dot: 'var(--t-dot-career)', count: bucketCounts.career },
    { id: 'notice', label: 'Notices', dot: 'var(--t-dot-notice)', count: bucketCounts.notice },
  ];

  const syncDotColor = !isOnline
    ? 'var(--t-warn)'
    : mode === 'live'
      ? unsyncedCount > 0
        ? 'var(--t-warn)'
        : 'var(--t-ok)'
      : 'var(--t-ink-3)';

  const content = (
    <div className="flex flex-col justify-between h-full px-3 py-3.5 select-none">
      <div className="space-y-5">
        <div className="flex items-center justify-between px-2">
          <div className="flex items-center gap-2">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M2.5 4H13.5M2.5 8H10M2.5 12H7"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
              <circle cx="12.5" cy="11.5" r="1.75" fill="var(--t-accent)" />
            </svg>
            <span className="text-[14px] font-semibold tracking-[-0.02em]">Triage</span>
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{ backgroundColor: syncDotColor }}
              title={
                !isOnline
                  ? 'Offline'
                  : mode === 'live'
                    ? unsyncedCount > 0
                      ? `${unsyncedCount} pending changes`
                      : 'Up to date'
                    : 'Local preview'
              }
            />
          </div>
          {mobileDrawerOpen && (
            <button
              type="button"
              onClick={onCloseMobileDrawer}
              className="p-1 rounded lg:hidden cursor-pointer"
              style={{ color: 'var(--t-ink-3)' }}
              aria-label="Close navigation"
            >
              <X size={15} strokeWidth={1.5} />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            onCloseMobileDrawer();
            onOpenCommandPalette();
          }}
          className="w-full h-8 px-2.5 rounded-[7px] flex items-center justify-between text-xs row-hover ease-triage transition-colors cursor-pointer"
          style={{ background: 'var(--t-surface)', color: 'var(--t-ink-3)' }}
        >
          <span className="flex items-center gap-2">
            <Search size={13} strokeWidth={1.5} />
            <span>Search or jump</span>
          </span>
          <span className="font-mono-num text-[11px]">Ctrl K</span>
        </button>

        <nav className="space-y-0.5" aria-label="Workspace navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  onChangeView(item.id);
                  onCloseMobileDrawer();
                }}
                className="relative w-full h-8 px-2.5 rounded-[7px] flex items-center justify-between text-[13px] row-hover ease-triage transition-colors cursor-pointer"
                style={{
                  color: active ? 'var(--t-ink-1)' : 'var(--t-ink-2)',
                  fontWeight: active ? 500 : 400,
                }}
              >
                {active && (
                  <motion.span
                    layoutId="sidebar-active-pill"
                    transition={SNAP_SPRING}
                    className="absolute inset-0 rounded-[7px]"
                    style={{ backgroundColor: 'var(--t-active)' }}
                  />
                )}
                <span className="relative z-10 flex items-center gap-2.5">
                  <Icon size={15} strokeWidth={1.5} />
                  <span>{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span
                    className="relative z-10 text-xs font-mono-num flex items-center gap-1"
                    style={{ color: item.accentBadge ? 'var(--t-accent)' : 'var(--t-ink-3)' }}
                  >
                    {item.accentBadge && (
                      <span
                        className="w-1.5 h-1.5 rounded-full"
                        style={{ backgroundColor: 'var(--t-accent)' }}
                      />
                    )}
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="space-y-1">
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
                  onClick={() => {
                    onFilterBucket(b.id);
                    onCloseMobileDrawer();
                  }}
                  className="w-full h-7 px-2.5 rounded-[6px] flex items-center justify-between text-[13px] row-hover ease-triage transition-colors cursor-pointer"
                  style={{
                    background: active ? 'var(--t-active)' : 'transparent',
                    color: active ? 'var(--t-ink-1)' : 'var(--t-ink-2)',
                  }}
                >
                  <span className="flex items-center gap-2.5">
                    <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: b.dot }} />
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
        className="pt-3 flex items-center justify-between gap-1"
        style={{ borderTop: '1px solid var(--t-line)' }}
      >
        <button
          type="button"
          onClick={onToggleTheme}
          className="h-8 px-2.5 rounded-[7px] flex items-center gap-2 text-xs row-hover ease-triage transition-colors cursor-pointer"
          style={{ color: 'var(--t-ink-2)' }}
          aria-label="Toggle color theme"
        >
          {theme === 'obsidian' ? <Sun size={14} strokeWidth={1.5} /> : <Moon size={14} strokeWidth={1.5} />}
          <span>{theme === 'obsidian' ? 'Paper' : 'Obsidian'}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onCloseMobileDrawer();
            onOpenSettings();
          }}
          className="h-8 px-2.5 rounded-[7px] flex items-center gap-1.5 text-xs row-hover ease-triage transition-colors cursor-pointer"
          style={{ color: 'var(--t-ink-2)' }}
          aria-label="Open settings"
        >
          <Settings size={14} strokeWidth={1.5} />
          <span>Settings</span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      {!collapsed && (
        <aside
          className="hidden lg:block w-[220px] shrink-0 h-full"
          style={{
            backgroundColor: 'var(--t-sidebar)',
            borderRight: '1px solid var(--t-line)',
          }}
        >
          {content}
        </aside>
      )}

      <AnimatePresence>
        {mobileDrawerOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="fixed inset-0 z-[1500] lg:hidden flex"
            style={{ backgroundColor: 'var(--t-overlay)' }}
            onClick={onCloseMobileDrawer}
          >
            <motion.aside
              initial={{ x: -240 }}
              animate={{ x: 0 }}
              exit={{ x: -240 }}
              transition={{ duration: 0.2, ease: TRIAGE_EASE }}
              className="w-[240px] h-full"
              style={{
                backgroundColor: 'var(--t-sidebar)',
                borderRight: '1px solid var(--t-line)',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {content}
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
