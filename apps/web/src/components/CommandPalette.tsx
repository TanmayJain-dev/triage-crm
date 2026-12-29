import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  CalendarCheck,
  FileText,
  FolderKanban,
  GanttChart,
  GraduationCap,
  Inbox,
  PenTool,
  Plus,
  Search,
  Settings,
  Terminal,
} from 'lucide-react';
import { isCanvasNote } from '@triage/shared';
import type { Capture, Item, Note, Project } from '@triage/shared';
import type { NavView } from './Sidebar.tsx';

interface CommandPaletteProps {
  open: boolean;
  items: Item[];
  notes: Note[];
  projects: Project[];
  captures: Capture[];
  onClose: () => void;
  onNavigateView: (view: NavView) => void;
  onSelectItem: (id: string) => void;
  onOpenNote: (id: string) => void;
  onOpenCanvas: (id: string) => void;
  onOpenCapture: () => void;
  onOpenAiConsole: (initialText?: string) => void;
  onOpenSettings: () => void;
}

interface PaletteRow {
  id: string;
  group: string;
  label: string;
  meta?: string;
  icon: typeof Search;
  onRun: () => void;
}

export function CommandPalette({
  open,
  items,
  notes,
  projects,
  captures,
  onClose,
  onNavigateView,
  onSelectItem,
  onOpenNote,
  onOpenCanvas,
  onOpenCapture,
  onOpenAiConsole,
  onOpenSettings,
}: CommandPaletteProps) {
  const prefersReducedMotion = useReducedMotion();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
    }
  }, [open]);

  const rows = useMemo<PaletteRow[]>(() => {
    const q = query.trim().toLowerCase();
    const out: PaletteRow[] = [];

    const actions: PaletteRow[] = [
      {
        id: 'act-ai',
        group: 'Actions',
        label: query.trim()
          ? `Propose AI plan for "${query.trim().slice(0, 48)}"`
          : 'Open AI proposal console',
        meta: 'Preview first',
        icon: Terminal,
        onRun: () => onOpenAiConsole(query.trim()),
      },
      {
        id: 'act-capture',
        group: 'Actions',
        label: 'New item',
        meta: 'Quick add',
        icon: Plus,
        onRun: onOpenCapture,
      },
    ];

    const views: PaletteRow[] = [
      { id: 'v-today', group: 'Navigate', label: 'Today', icon: CalendarCheck, onRun: () => onNavigateView('today') },
      { id: 'v-roadmap', group: 'Navigate', label: 'Roadmap', icon: GanttChart, onRun: () => onNavigateView('roadmap') },
      { id: 'v-attention', group: 'Navigate', label: 'Attention', icon: Inbox, onRun: () => onNavigateView('attention') },
      { id: 'v-notes', group: 'Navigate', label: 'Notes', icon: FileText, onRun: () => onNavigateView('notes') },
      { id: 'v-academics', group: 'Navigate', label: 'Academics', icon: GraduationCap, onRun: () => onNavigateView('academics') },
      { id: 'v-canvas', group: 'Navigate', label: 'Canvas', icon: PenTool, onRun: () => onNavigateView('canvas') },
      { id: 'v-projects', group: 'Navigate', label: 'Projects', icon: FolderKanban, onRun: () => onNavigateView('projects') },
      { id: 'v-settings', group: 'Navigate', label: 'Settings', icon: Settings, onRun: onOpenSettings },
    ];

    for (const a of actions) {
      if (!q || a.label.toLowerCase().includes(q) || a.id === 'act-ai') out.push(a);
    }
    for (const v of views) {
      if (!q || v.label.toLowerCase().includes(q)) out.push(v);
    }

    const matchedItems = items
      .filter((i) => !q || i.title.toLowerCase().includes(q) || i.bodyMd.toLowerCase().includes(q))
      .slice(0, 6);
    for (const item of matchedItems) {
      out.push({
        id: `item-${item.id}`,
        group: 'Items',
        label: item.title,
        meta: item.status.replace('_', ' '),
        icon: CalendarCheck,
        onRun: () => onSelectItem(item.id),
      });
    }

    const matchedNotes = notes
      .filter(
        (n) =>
          !q ||
          n.title.toLowerCase().includes(q) ||
          (!isCanvasNote(n) && n.bodyMd.toLowerCase().includes(q))
      )
      .slice(0, 6);
    for (const note of matchedNotes) {
      const canvas = isCanvasNote(note);
      out.push({
        id: `note-${note.id}`,
        group: canvas ? 'Boards' : 'Notes',
        label: note.title,
        meta: note.folder,
        icon: canvas ? PenTool : FileText,
        onRun: () => (canvas ? onOpenCanvas(note.id) : onOpenNote(note.id)),
      });
    }

    if (q) {
      const matchedCaptures = captures
        .filter((c) => !c.deletedAt && (c.rawText ?? '').toLowerCase().includes(q))
        .slice(0, 4);
      for (const cap of matchedCaptures) {
        out.push({
          id: `cap-${cap.id}`,
          group: 'Captures',
          label: (cap.rawText ?? '').slice(0, 72),
          meta: cap.channel,
          icon: Inbox,
          onRun: () => onNavigateView('attention'),
        });
      }
    }

    const matchedProjects = projects
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.domain.toLowerCase().includes(q))
      .slice(0, 4);
    for (const p of matchedProjects) {
      out.push({
        id: `proj-${p.id}`,
        group: 'Projects',
        label: p.name,
        meta: p.domain,
        icon: FolderKanban,
        onRun: () => onNavigateView('projects'),
      });
    }

    return out;
  }, [
    query,
    items,
    notes,
    projects,
    captures,
    onNavigateView,
    onSelectItem,
    onOpenNote,
    onOpenCanvas,
    onOpenCapture,
    onOpenAiConsole,
    onOpenSettings,
  ]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(rows.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && rows[activeIndex]) {
      e.preventDefault();
      const target = rows[activeIndex];
      onClose();
      target.onRun();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.07 }}
          className="fixed inset-0 z-[1500] flex items-start justify-center pt-[12vh] px-4"
          style={{ backgroundColor: 'var(--t-overlay)' }}
          onClick={onClose}
        >
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.99, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.99, y: -3 }}
            transition={{ duration: 0.08 }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={handleKeyDown}
            className="w-full max-w-[560px] rounded-[12px] overflow-hidden"
            style={{
              backgroundColor: 'var(--t-elevated)',
              border: '1px solid var(--t-line-strong)',
              boxShadow: 'var(--t-shadow-modal)',
            }}
          >
            <div
              className="px-4 h-12 flex items-center gap-3"
              style={{ borderBottom: '1px solid var(--t-line)' }}
            >
              <Search size={15} strokeWidth={1.5} style={{ color: 'var(--t-ink-3)' }} />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                placeholder="Search items, notes, captures, boards, or projects..."
                className="flex-1 bg-transparent text-[13px]"
                style={{ color: 'var(--t-ink-1)' }}
              />
              <span className="keycap">Esc</span>
            </div>

            <div className="max-h-[360px] overflow-y-auto subtle-scroll py-2 pb-3">
              {rows.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs" style={{ color: 'var(--t-ink-3)' }}>
                  No matching items or commands.
                </div>
              ) : (
                rows.map((row, idx) => {
                  const Icon = row.icon;
                  const active = idx === activeIndex;
                  const prevGroup = rows[idx - 1]?.group;
                  const showGroup = row.group !== prevGroup;

                  return (
                    <div key={row.id}>
                      {showGroup && (
                        <div
                          className="px-4 pt-2 pb-1 text-xs font-medium"
                          style={{ color: 'var(--t-ink-3)' }}
                        >
                          {row.group}
                        </div>
                      )}
                      <button
                        type="button"
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => {
                          onClose();
                          row.onRun();
                        }}
                        className="w-full px-4 py-2 flex items-center justify-between gap-3 text-left text-[13px] cursor-pointer"
                        style={{
                          backgroundColor: active ? 'var(--t-active)' : 'transparent',
                          color: active ? 'var(--t-ink-1)' : 'var(--t-ink-2)',
                        }}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Icon size={14} strokeWidth={1.5} className="shrink-0" style={{ color: 'var(--t-ink-3)' }} />
                          <span className="truncate">{row.label}</span>
                        </span>
                        {row.meta && (
                          <span className="text-[11px] font-mono-num shrink-0" style={{ color: 'var(--t-ink-3)' }}>
                            {row.meta}
                          </span>
                        )}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
