import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Activity,
  CheckCircle2,
  Circle,
  ExternalLink,
  FileText,
  FolderPlus,
  Globe,
  LayoutGrid,
  List,
  Monitor,
  Pencil,
  Plus,
  RefreshCw,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import { formatRelativeTime, isCanvasNote, safeExternalUrl } from '@triage/shared';
import type { Item, Note, Project } from '@triage/shared';
import type { ProjectDrawerTab, ProjectsRouteParams, ProjectsTab } from '../lib/router.ts';
import { Select } from './Select.tsx';

type DrawerTab = ProjectDrawerTab;

interface ProjectsViewProps {
  projects: Project[];
  items: Item[];
  notes: Note[];
  routeParams?: ProjectsRouteParams;
  projectsLoaded?: boolean;
  onRouteChange?: (next: ProjectsRouteParams, mode?: 'push' | 'replace') => void;
  onCreateProject: (input: {
    name: string;
    domain: Project['domain'];
    repoUrl: string | null;
    liveUrl: string | null;
    status: Project['status'];
  }) => void;
  onUpdateProject: (project: Project, patch: Partial<Project>) => void;
  onDeleteProject: (project: Project) => void;
  onImportStarterRepos: () => Promise<void>;
  onOpenNote: (noteId: string) => void;
  onCreateNoteForProject: (project: Project, title: string) => Promise<string>;
  onCreateTaskForProject: (project: Project, title: string) => void;
  onToggleItemDone: (item: Item) => void;
  onOpenItem: (itemId: string) => void;
}

const DOMAINS: Array<'all' | Project['domain']> = [
  'all',
  'college',
  'engineering',
  'career',
  'freelance',
  'personal',
];

const DOMAIN_OPTIONS: Array<{ value: Project['domain']; label: string }> = [
  { value: 'college', label: 'College' },
  { value: 'engineering', label: 'Engineering' },
  { value: 'career', label: 'Career' },
  { value: 'freelance', label: 'Freelance' },
  { value: 'personal', label: 'Personal' },
];

const STATUS_OPTIONS: Array<{ value: Project['status']; label: string }> = [
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Paused' },
  { value: 'shipped', label: 'Shipped' },
  { value: 'archived', label: 'Archived' },
];

function statusColor(status: Project['status']): string {
  if (status === 'shipped') return 'var(--t-ok)';
  if (status === 'active') return 'var(--t-status-active)';
  if (status === 'paused') return 'var(--t-warn)';
  return 'var(--t-ink-3)';
}

function previewableHttpsUrl(raw: string | null | undefined): string | null {
  const safe = safeExternalUrl(raw);
  if (!safe) return null;
  if (safe.startsWith('https://')) return safe;
  return null;
}

export function ProjectsView({
  projects,
  items,
  notes,
  routeParams,
  projectsLoaded = true,
  onRouteChange,
  onCreateProject,
  onUpdateProject,
  onDeleteProject,
  onImportStarterRepos,
  onOpenNote,
  onCreateNoteForProject,
  onCreateTaskForProject,
  onToggleItemDone,
  onOpenItem,
}: ProjectsViewProps) {
  const prefersReducedMotion = useReducedMotion();
  const [localTab, setLocalTab] = useState<ProjectsTab>('directory');
  const [localDomainFilter, setLocalDomainFilter] = useState<'all' | Project['domain']>('all');
  const [layout, setLayout] = useState<'table' | 'grid'>('table');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Project | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  const [localSelectedProjectId, setLocalSelectedProjectId] = useState<string | null>(null);
  const [localDrawerTab, setLocalDrawerTab] = useState<DrawerTab>('overview');
  const [previewViewport, setPreviewViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [previewKey, setPreviewKey] = useState(0);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newNoteTitle, setNewNoteTitle] = useState('');
  const [drawerConfirmDelete, setDrawerConfirmDelete] = useState(false);

  const controlled = Boolean(routeParams && onRouteChange);
  const tab: ProjectsTab = controlled ? routeParams!.ptab : localTab;
  const domainFilter: 'all' | Project['domain'] = controlled ? routeParams!.domain : localDomainFilter;
  const selectedProjectId: string | null = controlled ? routeParams!.projectId : localSelectedProjectId;
  const drawerTab: DrawerTab = controlled ? routeParams!.dtab : localDrawerTab;

  const setTab = (nextTab: ProjectsTab) => {
    if (controlled) {
      onRouteChange!(
        {
          ...routeParams!,
          ptab: nextTab,
          projectId: nextTab === 'analytics' ? null : routeParams!.projectId,
          dtab: nextTab === 'analytics' ? 'overview' : routeParams!.dtab,
        },
        'replace'
      );
    } else {
      setLocalTab(nextTab);
    }
  };

  const setDomainFilter = (nextDomain: 'all' | Project['domain']) => {
    if (controlled) {
      onRouteChange!({ ...routeParams!, domain: nextDomain }, 'replace');
    } else {
      setLocalDomainFilter(nextDomain);
    }
  };

  const setSelectedProjectId = (nextId: string | null, mode: 'push' | 'replace' = 'push') => {
    if (controlled) {
      onRouteChange!(
        {
          ...routeParams!,
          projectId: nextId,
          dtab: nextId ? routeParams!.dtab : 'overview',
        },
        mode
      );
    } else {
      setLocalSelectedProjectId(nextId);
    }
  };

  const setDrawerTab = (nextDrawerTab: DrawerTab) => {
    if (controlled) {
      onRouteChange!({ ...routeParams!, dtab: nextDrawerTab }, 'replace');
    } else {
      setLocalDrawerTab(nextDrawerTab);
    }
  };

  const [name, setName] = useState('');
  const [domain, setDomain] = useState<Project['domain']>('engineering');
  const [repoUrl, setRepoUrl] = useState('');
  const [liveUrl, setLiveUrl] = useState('');
  const [status, setStatus] = useState<Project['status']>('active');

  const selectedProject = useMemo(
    () => (projectsLoaded || projects.length > 0
      ? projects.find((p) => !p.deletedAt && p.id === selectedProjectId) ?? null
      : null),
    [projects, projectsLoaded, selectedProjectId]
  );

  useEffect(() => {
    setDrawerConfirmDelete(false);
    setNewTaskTitle('');
    setNewNoteTitle('');
  }, [selectedProjectId]);

  useEffect(() => {
    if (!selectedProject) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        setSelectedProjectId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedProject]);

  const openItemsByProject = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of items) {
      if (item.deletedAt || item.status === 'done' || item.status === 'archived' || !item.projectId) {
        continue;
      }
      map.set(item.projectId, (map.get(item.projectId) ?? 0) + 1);
    }
    return map;
  }, [items]);

  const notesByProject = useMemo(() => {
    const map = new Map<string, Note[]>();
    for (const n of notes) {
      if (n.deletedAt || isCanvasNote(n) || !n.linkedProjectId) continue;
      const list = map.get(n.linkedProjectId) ?? [];
      list.push(n);
      map.set(n.linkedProjectId, list);
    }
    return map;
  }, [notes]);

  const activeProjects = useMemo(
    () =>
      projects.filter(
        (p) => !p.deletedAt && (domainFilter === 'all' || p.domain === domainFilter)
      ),
    [projects, domainFilter]
  );

  const selectedProjectTasks = useMemo(
    () =>
      selectedProject
        ? items.filter((i) => !i.deletedAt && i.status !== 'archived' && i.projectId === selectedProject.id)
        : [],
    [items, selectedProject]
  );

  const selectedProjectNotes = useMemo(
    () => (selectedProject ? notesByProject.get(selectedProject.id) ?? [] : []),
    [notesByProject, selectedProject]
  );

  const openNewForm = () => {
    setEditing(null);
    setName('');
    setDomain('engineering');
    setRepoUrl('');
    setLiveUrl('');
    setStatus('active');
    setFormOpen(true);
  };

  const openEditForm = (p: Project) => {
    setEditing(p);
    setName(p.name);
    setDomain(p.domain);
    setRepoUrl(p.repoUrl ?? '');
    setLiveUrl(p.liveUrl ?? '');
    setStatus(p.status);
    setFormOpen(true);
  };

  const openProjectDrawer = (p: Project, initialTab: DrawerTab = 'overview') => {
    if (controlled) {
      onRouteChange!(
        { ...routeParams!, ptab: 'directory', projectId: p.id, dtab: initialTab },
        'push'
      );
    } else {
      setLocalSelectedProjectId(p.id);
      setLocalDrawerTab(initialTab);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const cleanRepo = safeExternalUrl(repoUrl);
    const cleanLive = safeExternalUrl(liveUrl);
    if (editing) {
      onUpdateProject(editing, {
        name: name.trim(),
        domain,
        repoUrl: cleanRepo,
        liveUrl: cleanLive,
        status,
      });
    } else {
      onCreateProject({
        name: name.trim(),
        domain,
        repoUrl: cleanRepo,
        liveUrl: cleanLive,
        status,
      });
    }
    setFormOpen(false);
    setEditing(null);
  };

  const selectedSafeRepo = selectedProject ? safeExternalUrl(selectedProject.repoUrl) : null;
  const selectedSafeLive = selectedProject ? safeExternalUrl(selectedProject.liveUrl) : null;
  const selectedIframeUrl = selectedProject ? previewableHttpsUrl(selectedProject.liveUrl) : null;
  const selectedOpenCount = selectedProjectTasks.filter((i) => i.status !== 'done').length;
  const selectedDoneCount = selectedProjectTasks.filter((i) => i.status === 'done').length;

  return (
    <div className="max-w-[1080px] mx-auto px-5 md:px-8 py-5 space-y-5">
      {/* Directory | Analytics underline switcher */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 pb-2"
        style={{ borderBottom: '1px solid var(--t-line)' }}
      >
        <div className="flex items-center gap-5 text-xs">
          {(['directory', 'analytics'] as ProjectsTab[]).map((t) => {
            const active = tab === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className="relative pb-2 capitalize cursor-pointer"
                style={{
                  color: active ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                  fontWeight: active ? 500 : 400,
                }}
              >
                {t}
                {active && (
                  <motion.span
                    layoutId="projects-tab-underline"
                    className="absolute left-0 right-0 -bottom-[9px] h-[2px]"
                    style={{ backgroundColor: 'var(--t-ink-1)' }}
                    transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                  />
                )}
              </button>
            );
          })}
        </div>

        {tab === 'directory' && (
          <div className="flex items-center gap-2">
            <div
              className="inline-flex rounded-[6px] p-0.5"
              style={{ backgroundColor: 'var(--t-surface)' }}
            >
              <button
                type="button"
                onClick={() => setLayout('table')}
                className="h-6 w-7 rounded flex items-center justify-center cursor-pointer"
                style={{
                  backgroundColor: layout === 'table' ? 'var(--t-elevated)' : 'transparent',
                  color: layout === 'table' ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                }}
                aria-label="Table layout"
              >
                <List size={13} strokeWidth={1.5} />
              </button>
              <button
                type="button"
                onClick={() => setLayout('grid')}
                className="h-6 w-7 rounded flex items-center justify-center cursor-pointer"
                style={{
                  backgroundColor: layout === 'grid' ? 'var(--t-elevated)' : 'transparent',
                  color: layout === 'grid' ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                }}
                aria-label="Grid layout"
              >
                <LayoutGrid size={13} strokeWidth={1.5} />
              </button>
            </div>

            <button
              type="button"
              onClick={openNewForm}
              className="h-7 px-3 rounded-[7px] flex items-center gap-1.5 text-xs font-medium cursor-pointer"
              style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
            >
              <Plus size={13} strokeWidth={1.75} />
              <span>New project</span>
            </button>
          </div>
        )}
      </div>

      {/* ANALYTICS TAB — Honest Sprint 4 first-party analytics shell (zero fake metrics!) */}
      {tab === 'analytics' ? (
        <div
          className="rounded-[10px] p-8 md:p-10 max-w-[680px] mx-auto my-6 space-y-4 specular-top"
          style={{
            backgroundColor: 'var(--t-elevated)',
            border: '1px solid var(--t-line)',
          }}
        >
          <div className="flex items-center gap-2.5">
            <Activity size={18} strokeWidth={1.5} style={{ color: 'var(--t-accent)' }} />
            <h2 className="text-[16px] font-semibold tracking-[-0.015em] m-0">
              First-party project analytics
            </h2>
          </div>
          <p className="text-[13px] leading-relaxed m-0" style={{ color: 'var(--t-ink-2)' }}>
            Triage is replacing external site trackers with a private, first-party analytics hub for
            your deployed web projects. Ingestion endpoints and daily rollups are scheduled for
            Sprint 4 — no placeholder metrics are shown here.
          </p>
          <div
            className="pt-3 flex flex-wrap items-center justify-between gap-2 text-xs font-mono-num"
            style={{ borderTop: '1px solid var(--t-line)', color: 'var(--t-ink-3)' }}
          >
            <span>{projects.filter((p) => !p.deletedAt).length} projects registered</span>
            <span>Ingestion: Sprint 4</span>
          </div>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-1 overflow-x-auto subtle-scroll">
            {DOMAINS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDomainFilter(d)}
                className="h-7 px-2.5 rounded-[6px] text-xs capitalize cursor-pointer"
                style={{
                  backgroundColor: domainFilter === d ? 'var(--t-active)' : 'transparent',
                  color: domainFilter === d ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                }}
              >
                {d}
              </button>
            ))}
          </div>

          <AnimatePresence initial={false}>
            {formOpen && (
              <motion.form
                key="project-form"
                initial={{ opacity: 0, y: -8, scale: 0.99 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.99 }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                onSubmit={handleSubmit}
                className="rounded-[8px] p-4 space-y-3.5 specular-top"
                style={{
                  backgroundColor: 'var(--t-elevated)',
                  border: '1px solid var(--t-line-strong)',
                }}
              >
              <div className="flex items-center justify-between text-xs font-medium">
                <span>{editing ? `Edit ${editing.name}` : 'Create project'}</span>
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="p-1 rounded row-hover cursor-pointer"
                  style={{ color: 'var(--t-ink-3)' }}
                  aria-label="Close project form"
                >
                  <X size={14} strokeWidth={1.5} />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="space-y-1">
                  <label htmlFor="proj-name" className="block" style={{ color: 'var(--t-ink-3)' }}>
                    Name
                  </label>
                  <input
                    id="proj-name"
                    type="text"
                    required
                    placeholder="Project name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-[6px]"
                    style={{
                      backgroundColor: 'var(--t-surface)',
                      color: 'var(--t-ink-1)',
                      border: '1px solid var(--t-line)',
                    }}
                  />
                </div>
                <div className="space-y-1">
                  <span className="block" style={{ color: 'var(--t-ink-3)' }}>
                    Domain
                  </span>
                  <Select
                    value={domain}
                    onChange={(nextDomain) => setDomain(nextDomain)}
                    options={DOMAIN_OPTIONS}
                    ariaLabel="Project domain"
                    className="w-full"
                  />
                </div>
                <div className="space-y-1">
                  <span className="block" style={{ color: 'var(--t-ink-3)' }}>
                    Status
                  </span>
                  <Select
                    value={status}
                    onChange={(nextStatus) => setStatus(nextStatus)}
                    options={STATUS_OPTIONS}
                    ariaLabel="Project status"
                    className="w-full"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="space-y-1">
                  <label htmlFor="proj-repo" className="block" style={{ color: 'var(--t-ink-3)' }}>
                    GitHub repository
                  </label>
                  <input
                    id="proj-repo"
                    type="url"
                    placeholder="https://github.com/..."
                    value={repoUrl}
                    onChange={(e) => setRepoUrl(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-[6px] font-mono-num"
                    style={{
                      backgroundColor: 'var(--t-surface)',
                      color: 'var(--t-ink-1)',
                      border: '1px solid var(--t-line)',
                    }}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="proj-live" className="block" style={{ color: 'var(--t-ink-3)' }}>
                    Live URL
                  </label>
                  <input
                    id="proj-live"
                    type="url"
                    placeholder="https://..."
                    value={liveUrl}
                    onChange={(e) => setLiveUrl(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-[6px] font-mono-num"
                    style={{
                      backgroundColor: 'var(--t-surface)',
                      color: 'var(--t-ink-1)',
                      border: '1px solid var(--t-line)',
                    }}
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="h-7 px-3 rounded-[6px] text-xs row-hover cursor-pointer"
                  style={{ color: 'var(--t-ink-2)' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-7 px-3.5 rounded-[6px] text-xs font-medium cursor-pointer"
                  style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                >
                  {editing ? 'Save changes' : 'Create project'}
                </button>
              </div>
              </motion.form>
            )}
          </AnimatePresence>

          {projects.filter((p) => !p.deletedAt).length === 0 ? (
            <div
              className="rounded-[10px] py-14 px-6 text-center space-y-4"
              style={{ border: '1px dashed var(--t-line-strong)' }}
            >
              <FolderPlus size={22} strokeWidth={1.5} className="mx-auto" style={{ color: 'var(--t-ink-3)' }} />
              <div className="space-y-1">
                <div className="text-sm font-medium">No projects tracked yet</div>
                <p className="text-xs m-0" style={{ color: 'var(--t-ink-3)' }}>
                  Create your first project or import your starter repositories.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={openNewForm}
                  className="h-8 px-3.5 rounded-[7px] text-xs font-medium cursor-pointer"
                  style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                >
                  + Create first project
                </button>
                <button
                  type="button"
                  disabled={importing}
                  onClick={async () => {
                    setImporting(true);
                    try {
                      await onImportStarterRepos();
                    } finally {
                      setImporting(false);
                    }
                  }}
                  className="h-8 px-3.5 rounded-[7px] text-xs row-hover cursor-pointer"
                  style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
                >
                  {importing ? 'Importing...' : 'Load starter repos'}
                </button>
              </div>
            </div>
          ) : activeProjects.length === 0 ? (
            <div className="py-12 text-center text-xs" style={{ color: 'var(--t-ink-3)' }}>
              No projects in {domainFilter}.
            </div>
          ) : layout === 'table' ? (
            <div className="overflow-x-auto subtle-scroll">
              <div className="min-w-[660px]" style={{ borderTop: '1px solid var(--t-line)' }}>
                <div
                  className="grid grid-cols-12 py-2 px-2 text-xs font-medium"
                  style={{ borderBottom: '1px solid var(--t-line)', color: 'var(--t-ink-3)' }}
                >
                  <span className="col-span-3">Project</span>
                  <span className="col-span-2">Domain</span>
                  <span className="col-span-3">Repository</span>
                  <span className="col-span-1 text-right">Open</span>
                  <span className="col-span-2 pl-4">Status</span>
                  <span className="col-span-1 text-right">Actions</span>
                </div>

                {activeProjects.map((project) => {
                  const safeRepo = safeExternalUrl(project.repoUrl);
                  const safeLive = safeExternalUrl(project.liveUrl);
                  const repoLabel = safeRepo
                    ? safeRepo.replace(/^https?:\/\/github\.com\//, '')
                    : project.localPath ?? project.slug;
                  const openCount = openItemsByProject.get(project.id) ?? 0;
                  const linkedNotesCount = notesByProject.get(project.id)?.length ?? 0;
                  const confirming = confirmDeleteId === project.id;

                  return (
                    <div
                      key={project.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => openProjectDrawer(project, 'overview')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openProjectDrawer(project, 'overview');
                        }
                      }}
                      className="group grid grid-cols-12 py-2.5 px-2 text-[13px] items-center row-hover cursor-pointer"
                      style={{
                        borderBottom: '1px solid var(--t-line)',
                        backgroundColor:
                          selectedProjectId === project.id ? 'var(--t-active)' : 'transparent',
                      }}
                    >
                      <span className="col-span-3 min-w-0 pr-2">
                        <span className="block font-medium truncate">{project.name}</span>
                        {linkedNotesCount > 0 && (
                          <span className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                            {linkedNotesCount} {linkedNotesCount === 1 ? 'note' : 'notes'}
                          </span>
                        )}
                      </span>
                      <span className="col-span-2 text-xs capitalize" style={{ color: 'var(--t-ink-2)' }}>
                        {project.domain}
                      </span>
                      <span className="col-span-3 text-xs font-mono-num truncate pr-2">
                        {safeRepo ? (
                          <a
                            href={safeRepo}
                            target="_blank"
                            rel="noreferrer noopener"
                            onClick={(e) => e.stopPropagation()}
                            className="hover:underline"
                            style={{ color: 'var(--t-ink-3)' }}
                          >
                            {repoLabel}
                          </a>
                        ) : (
                          <span style={{ color: 'var(--t-ink-3)' }}>{repoLabel}</span>
                        )}
                      </span>
                      <span
                        className="col-span-1 text-xs font-mono-num text-right"
                        style={{ color: openCount > 0 ? 'var(--t-ink-1)' : 'var(--t-ink-3)' }}
                      >
                        {openCount}
                      </span>
                      <span
                        className="col-span-2 pl-4 text-xs font-mono-num capitalize"
                        style={{ color: statusColor(project.status) }}
                      >
                        {project.status}
                      </span>
                      <span
                        className="col-span-1 flex items-center justify-end gap-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {safeLive && (
                          <button
                            type="button"
                            onClick={() => openProjectDrawer(project, 'preview')}
                            style={{ color: 'var(--t-ink-2)' }}
                            className="p-0.5 rounded row-hover cursor-pointer"
                            title={`Preview ${project.name}`}
                            aria-label={`Preview ${project.name}`}
                          >
                            <Globe size={13} strokeWidth={1.5} />
                          </button>
                        )}
                        {confirming ? (
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteProject(project);
                              setConfirmDeleteId(null);
                              if (selectedProjectId === project.id) setSelectedProjectId(null, 'replace');
                            }}
                            className="px-1.5 py-0.5 rounded text-[11px] font-medium cursor-pointer"
                            style={{ backgroundColor: 'var(--t-danger)', color: 'var(--t-danger-fg)' }}
                          >
                            Delete
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditForm(project)}
                              style={{ color: 'var(--t-ink-3)' }}
                              className="sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 cursor-pointer"
                              title="Edit project"
                              aria-label={`Edit ${project.name}`}
                            >
                              <Pencil size={13} strokeWidth={1.5} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(project.id)}
                              style={{ color: 'var(--t-ink-3)' }}
                              className="sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 cursor-pointer"
                              title="Delete project"
                              aria-label={`Delete ${project.name}`}
                            >
                              <Trash2 size={13} strokeWidth={1.5} />
                            </button>
                          </>
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {activeProjects.map((project) => {
                const safeRepo = safeExternalUrl(project.repoUrl);
                const safeLive = safeExternalUrl(project.liveUrl);
                const openCount = openItemsByProject.get(project.id) ?? 0;
                const linkedNotesCount = notesByProject.get(project.id)?.length ?? 0;
                const confirming = confirmDeleteId === project.id;
                return (
                  <div
                    key={project.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => openProjectDrawer(project, 'overview')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openProjectDrawer(project, 'overview');
                      }
                    }}
                    className="group rounded-[8px] p-4 space-y-3 specular-top cursor-pointer row-hover"
                    style={{
                      backgroundColor: 'var(--t-elevated)',
                      border: `1px solid ${selectedProjectId === project.id ? 'var(--t-line-strong)' : 'var(--t-line)'}`,
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[14px] font-medium truncate">{project.name}</div>
                        <div className="text-xs capitalize" style={{ color: statusColor(project.status) }}>
                          {project.domain} · {project.status} · {openCount} open
                          {linkedNotesCount > 0 ? ` · ${linkedNotesCount} notes` : ''}
                        </div>
                      </div>
                      <div
                        className="flex items-center gap-1.5 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {confirming ? (
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteProject(project);
                              setConfirmDeleteId(null);
                              if (selectedProjectId === project.id) setSelectedProjectId(null, 'replace');
                            }}
                            className="px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer"
                            style={{ backgroundColor: 'var(--t-danger)', color: 'var(--t-danger-fg)' }}
                          >
                            Delete
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditForm(project)}
                              style={{ color: 'var(--t-ink-3)' }}
                              className="p-0.5 rounded row-hover cursor-pointer"
                              aria-label={`Edit ${project.name}`}
                            >
                              <Pencil size={13} strokeWidth={1.5} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(project.id)}
                              style={{ color: 'var(--t-ink-3)' }}
                              className="p-0.5 rounded row-hover cursor-pointer"
                              aria-label={`Delete ${project.name}`}
                            >
                              <Trash2 size={13} strokeWidth={1.5} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-3 text-xs font-mono-num"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {safeRepo && (
                        <a
                          href={safeRepo}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="hover:underline"
                          style={{ color: 'var(--t-ink-2)' }}
                        >
                          GitHub
                        </a>
                      )}
                      {safeLive && (
                        <button
                          type="button"
                          onClick={() => openProjectDrawer(project, 'preview')}
                          className="flex items-center gap-1 hover:underline cursor-pointer"
                          style={{ color: 'var(--t-ink-1)' }}
                        >
                          <Globe size={11} strokeWidth={1.5} />
                          <span>Preview</span>
                        </button>
                      )}
                      {safeLive && (
                        <a
                          href={safeLive}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="flex items-center gap-1 hover:underline ml-auto"
                          style={{ color: 'var(--t-ink-3)' }}
                          aria-label={`Open ${project.name} in new tab`}
                        >
                          <ExternalLink size={11} strokeWidth={1.5} />
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Project Detail Slide-Over Drawer (Overview | Notes | Tasks | Live preview) */}
      <AnimatePresence>
        {selectedProject && (
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12 }}
            className="fixed top-0 md:top-12 bottom-0 inset-x-0 z-[1200] flex justify-end"
            style={{ backgroundColor: 'var(--t-overlay)' }}
            onClick={() => setSelectedProjectId(null)}
          >
            <motion.aside
              initial={prefersReducedMotion ? false : { x: 28, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { x: 28, opacity: 0 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
              className={`h-full w-full flex flex-col ${
                drawerTab === 'preview' ? 'max-w-[780px]' : 'max-w-[540px]'
              }`}
              style={{
                backgroundColor: 'var(--t-elevated)',
                borderLeft: '1px solid var(--t-line-strong)',
                boxShadow: 'var(--t-shadow-drawer)',
              }}
            >
              <div
                className="px-5 pt-4 pb-0 space-y-3 shrink-0"
                style={{ borderBottom: '1px solid var(--t-line)' }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-[17px] font-semibold tracking-[-0.02em] truncate m-0">
                      {selectedProject.name}
                    </h2>
                    <div className="text-xs capitalize mt-0.5 flex items-center gap-2" style={{ color: 'var(--t-ink-3)' }}>
                      <span>{selectedProject.domain}</span>
                      <span>·</span>
                      <span style={{ color: statusColor(selectedProject.status) }}>
                        {selectedProject.status}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedProjectId(null)}
                    className="h-7 w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer shrink-0"
                    style={{ color: 'var(--t-ink-3)' }}
                    aria-label="Close project details"
                  >
                    <X size={15} strokeWidth={1.5} />
                  </button>
                </div>

                <div className="flex items-center gap-5 text-xs overflow-x-auto subtle-scroll">
                  {(
                    [
                      { id: 'overview', label: 'Overview' },
                      { id: 'notes', label: `Notes (${selectedProjectNotes.length})` },
                      { id: 'tasks', label: `Tasks (${selectedOpenCount})` },
                      { id: 'preview', label: 'Live preview' },
                    ] as Array<{ id: DrawerTab; label: string }>
                  ).map((t) => {
                    const active = drawerTab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setDrawerTab(t.id)}
                        className="relative pb-2.5 whitespace-nowrap cursor-pointer"
                        style={{
                          color: active ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                          fontWeight: active ? 500 : 400,
                        }}
                      >
                        {t.label}
                        {active && (
                          <motion.span
                            layoutId="project-drawer-tab"
                            className="absolute left-0 right-0 bottom-0 h-[2px]"
                            style={{ backgroundColor: 'var(--t-ink-1)' }}
                            transition={{ duration: 0.14 }}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto subtle-scroll p-5 flex flex-col">
                {drawerTab === 'overview' && (
                  <div className="space-y-5 text-xs">
                    <div className="grid grid-cols-3 gap-2.5">
                      <div className="rounded-[7px] p-3 space-y-0.5" style={{ backgroundColor: 'var(--t-surface)' }}>
                        <div style={{ color: 'var(--t-ink-3)' }}>Open tasks</div>
                        <div className="text-[18px] font-semibold font-mono-num">{selectedOpenCount}</div>
                      </div>
                      <div className="rounded-[7px] p-3 space-y-0.5" style={{ backgroundColor: 'var(--t-surface)' }}>
                        <div style={{ color: 'var(--t-ink-3)' }}>Done</div>
                        <div className="text-[18px] font-semibold font-mono-num">{selectedDoneCount}</div>
                      </div>
                      <div className="rounded-[7px] p-3 space-y-0.5" style={{ backgroundColor: 'var(--t-surface)' }}>
                        <div style={{ color: 'var(--t-ink-3)' }}>Notes</div>
                        <div className="text-[18px] font-semibold font-mono-num">{selectedProjectNotes.length}</div>
                      </div>
                    </div>

                    <div style={{ borderTop: '1px solid var(--t-line)' }}>
                      <div
                        className="py-2.5 flex items-center justify-between gap-3"
                        style={{ borderBottom: '1px solid var(--t-line)' }}
                      >
                        <span style={{ color: 'var(--t-ink-3)' }}>Repository</span>
                        {selectedSafeRepo ? (
                          <a
                            href={selectedSafeRepo}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="inline-flex items-center gap-1 font-mono-num truncate hover:underline"
                            style={{ color: 'var(--t-ink-1)' }}
                          >
                            <span className="truncate max-w-[260px]">
                              {selectedSafeRepo.replace(/^https?:\/\/github\.com\//, '')}
                            </span>
                            <ExternalLink size={11} strokeWidth={1.5} className="shrink-0" />
                          </a>
                        ) : (
                          <span style={{ color: 'var(--t-ink-3)' }}>Not linked</span>
                        )}
                      </div>

                      <div
                        className="py-2.5 flex items-center justify-between gap-3"
                        style={{ borderBottom: '1px solid var(--t-line)' }}
                      >
                        <span style={{ color: 'var(--t-ink-3)' }}>Live URL</span>
                        {selectedSafeLive ? (
                          <div className="flex items-center gap-2 min-w-0">
                            <button
                              type="button"
                              onClick={() => setDrawerTab('preview')}
                              className="truncate max-w-[220px] font-mono-num hover:underline cursor-pointer"
                              style={{ color: 'var(--t-accent)' }}
                            >
                              {selectedSafeLive.replace(/^https?:\/\//, '')}
                            </button>
                            <a
                              href={selectedSafeLive}
                              target="_blank"
                              rel="noreferrer noopener"
                              style={{ color: 'var(--t-ink-2)' }}
                              aria-label="Open live site in new tab"
                            >
                              <ExternalLink size={11} strokeWidth={1.5} />
                            </a>
                          </div>
                        ) : (
                          <span style={{ color: 'var(--t-ink-3)' }}>Not deployed yet</span>
                        )}
                      </div>

                      <div
                        className="py-2.5 flex items-center justify-between gap-3"
                        style={{ borderBottom: '1px solid var(--t-line)' }}
                      >
                        <span style={{ color: 'var(--t-ink-3)' }}>Updated</span>
                        <span className="font-mono-num" style={{ color: 'var(--t-ink-2)' }}>
                          {formatRelativeTime(selectedProject.updatedAt)}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2">
                      {selectedSafeLive && (
                        <button
                          type="button"
                          onClick={() => setDrawerTab('preview')}
                          className="h-8 px-3.5 rounded-[7px] flex items-center gap-1.5 font-medium cursor-pointer"
                          style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                        >
                          <Globe size={13} strokeWidth={1.5} />
                          <span>Open live preview</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditForm(selectedProject)}
                        className="h-8 px-3 rounded-[7px] flex items-center gap-1.5 row-hover cursor-pointer"
                        style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
                      >
                        <Pencil size={13} strokeWidth={1.5} />
                        <span>Edit</span>
                      </button>
                      {drawerConfirmDelete ? (
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteProject(selectedProject);
                            setSelectedProjectId(null, 'replace');
                          }}
                          className="h-8 px-3 rounded-[7px] font-medium ml-auto cursor-pointer"
                          style={{ backgroundColor: 'var(--t-danger)', color: 'var(--t-danger-fg)' }}
                        >
                          Confirm delete
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setDrawerConfirmDelete(true)}
                          className="h-8 px-3 rounded-[7px] flex items-center gap-1.5 row-hover ml-auto cursor-pointer"
                          style={{ color: 'var(--t-danger)' }}
                        >
                          <Trash2 size={13} strokeWidth={1.5} />
                          <span>Delete</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {drawerTab === 'notes' && (
                  <div className="space-y-4">
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const title = newNoteTitle.trim() || `${selectedProject.name} notes`;
                        const id = await onCreateNoteForProject(selectedProject, title);
                        setNewNoteTitle('');
                        if (!controlled) setLocalSelectedProjectId(null);
                        onOpenNote(id);
                      }}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        value={newNoteTitle}
                        onChange={(e) => setNewNoteTitle(e.target.value)}
                        placeholder={`New note for ${selectedProject.name}…`}
                        className="flex-1 h-8 px-2.5 rounded-[6px] text-xs"
                        style={{
                          backgroundColor: 'var(--t-surface)',
                          color: 'var(--t-ink-1)',
                          border: '1px solid var(--t-line)',
                        }}
                      />
                      <button
                        type="submit"
                        className="h-8 px-3 rounded-[6px] flex items-center gap-1 text-xs font-medium cursor-pointer shrink-0"
                        style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                      >
                        <Plus size={13} strokeWidth={1.75} />
                        <span>New note</span>
                      </button>
                    </form>

                    {selectedProjectNotes.length === 0 ? (
                      <div className="py-12 text-center text-xs" style={{ color: 'var(--t-ink-3)' }}>
                        No notes linked yet. Create one above to start documenting this project.
                      </div>
                    ) : (
                      <div style={{ borderTop: '1px solid var(--t-line)' }}>
                        {selectedProjectNotes.map((note) => (
                          <button
                            key={note.id}
                            type="button"
                            onClick={() => {
                              if (!controlled) setLocalSelectedProjectId(null);
                              onOpenNote(note.id);
                            }}
                            className="w-full px-2 py-2.5 flex items-center justify-between gap-3 text-left row-hover cursor-pointer"
                            style={{ borderBottom: '1px solid var(--t-line)' }}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <FileText size={14} strokeWidth={1.5} style={{ color: 'var(--t-ink-3)' }} className="shrink-0" />
                              <span className="text-[13px] truncate" style={{ color: 'var(--t-ink-1)' }}>
                                {note.title}
                              </span>
                            </span>
                            <span className="text-[11px] font-mono-num shrink-0" style={{ color: 'var(--t-ink-3)' }}>
                              {formatRelativeTime(note.updatedAt)}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {drawerTab === 'tasks' && (
                  <div className="space-y-4">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!newTaskTitle.trim()) return;
                        onCreateTaskForProject(selectedProject, newTaskTitle.trim());
                        setNewTaskTitle('');
                      }}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        value={newTaskTitle}
                        onChange={(e) => setNewTaskTitle(e.target.value)}
                        placeholder={`Add a task for ${selectedProject.name}…`}
                        className="flex-1 h-8 px-2.5 rounded-[6px] text-xs"
                        style={{
                          backgroundColor: 'var(--t-surface)',
                          color: 'var(--t-ink-1)',
                          border: '1px solid var(--t-line)',
                        }}
                      />
                      <button
                        type="submit"
                        disabled={!newTaskTitle.trim()}
                        className="h-8 px-3 rounded-[6px] flex items-center gap-1 text-xs font-medium cursor-pointer disabled:opacity-45 shrink-0"
                        style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                      >
                        <Plus size={13} strokeWidth={1.75} />
                        <span>Add</span>
                      </button>
                    </form>

                    {selectedProjectTasks.length === 0 ? (
                      <div className="py-12 text-center text-xs" style={{ color: 'var(--t-ink-3)' }}>
                        No tasks linked to this project yet.
                      </div>
                    ) : (
                      <div style={{ borderTop: '1px solid var(--t-line)' }}>
                        {selectedProjectTasks.map((item) => {
                          const isDone = item.status === 'done';
                          return (
                            <div
                              key={item.id}
                              onClick={() => {
                                if (!controlled) setLocalSelectedProjectId(null);
                                onOpenItem(item.id);
                              }}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  if (!controlled) setLocalSelectedProjectId(null);
                                  onOpenItem(item.id);
                                }
                              }}
                              className="px-2 py-2.5 flex items-center justify-between gap-3 row-hover cursor-pointer"
                              style={{ borderBottom: '1px solid var(--t-line)' }}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <button
                                  type="button"
                                  aria-label={isDone ? 'Mark as incomplete' : 'Mark as complete'}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onToggleItemDone(item);
                                  }}
                                  className="shrink-0 cursor-pointer"
                                  style={{ color: isDone ? 'var(--t-ok)' : 'var(--t-ink-3)' }}
                                >
                                  {isDone ? (
                                    <CheckCircle2 size={15} strokeWidth={1.5} />
                                  ) : (
                                    <Circle size={15} strokeWidth={1.5} />
                                  )}
                                </button>
                                <span
                                  className={`text-[13px] truncate ${isDone ? 'line-through' : ''}`}
                                  style={{ color: isDone ? 'var(--t-ink-3)' : 'var(--t-ink-1)' }}
                                >
                                  {item.title}
                                </span>
                              </div>
                              <span className="text-[11px] font-mono-num shrink-0" style={{ color: 'var(--t-ink-3)' }}>
                                {item.status.replace('_', ' ')}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {drawerTab === 'preview' && (
                  <div className="flex-1 min-h-[420px] flex flex-col space-y-3">
                    {selectedIframeUrl ? (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div
                            className="inline-flex rounded-[6px] p-0.5"
                            style={{ backgroundColor: 'var(--t-surface)' }}
                          >
                            <button
                              type="button"
                              onClick={() => setPreviewViewport('desktop')}
                              className="h-6 px-2 rounded flex items-center gap-1 cursor-pointer"
                              style={{
                                backgroundColor:
                                  previewViewport === 'desktop' ? 'var(--t-elevated)' : 'transparent',
                                color:
                                  previewViewport === 'desktop' ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                              }}
                            >
                              <Monitor size={12} strokeWidth={1.5} />
                              <span>Desktop</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setPreviewViewport('mobile')}
                              className="h-6 px-2 rounded flex items-center gap-1 cursor-pointer"
                              style={{
                                backgroundColor:
                                  previewViewport === 'mobile' ? 'var(--t-elevated)' : 'transparent',
                                color:
                                  previewViewport === 'mobile' ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                              }}
                            >
                              <Smartphone size={12} strokeWidth={1.5} />
                              <span>390px</span>
                            </button>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setPreviewKey((k) => k + 1)}
                              className="h-7 px-2 rounded-[6px] flex items-center gap-1 row-hover cursor-pointer"
                              style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)' }}
                              aria-label="Reload preview"
                            >
                              <RefreshCw size={12} strokeWidth={1.5} />
                              <span>Reload</span>
                            </button>
                            <a
                              href={selectedIframeUrl}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="h-7 px-2.5 rounded-[6px] flex items-center gap-1 font-medium"
                              style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                            >
                              <span>Open in new tab</span>
                              <ExternalLink size={11} strokeWidth={1.75} />
                            </a>
                          </div>
                        </div>

                        <div
                          className="flex-1 min-h-[380px] rounded-[8px] overflow-hidden flex justify-center p-0"
                          style={{
                            border: '1px solid var(--t-line-strong)',
                            backgroundColor: 'var(--t-sidebar)',
                          }}
                        >
                          <iframe
                            key={`${selectedIframeUrl}-${previewKey}`}
                            src={selectedIframeUrl}
                            title={`${selectedProject.name} live preview`}
                            loading="lazy"
                            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                            referrerPolicy="no-referrer"
                            className="h-full bg-white transition-all duration-150"
                            style={{
                              width: previewViewport === 'mobile' ? '390px' : '100%',
                              maxWidth: '100%',
                              border: 'none',
                            }}
                          />
                        </div>

                        <p className="text-[11px] m-0" style={{ color: 'var(--t-ink-3)' }}>
                          Some deployed sites send frame-blocking headers and appear blank inside an
                          embed. Use Open in new tab whenever a preview refuses to load.
                        </p>
                      </>
                    ) : (
                      <div
                        className="flex-1 rounded-[8px] flex flex-col items-center justify-center p-8 text-center gap-3"
                        style={{ border: '1px dashed var(--t-line-strong)' }}
                      >
                        <Globe size={20} strokeWidth={1.5} style={{ color: 'var(--t-ink-3)' }} />
                        <div className="space-y-1">
                          <div className="text-sm font-medium">
                            {selectedSafeLive
                              ? 'Preview requires an HTTPS URL'
                              : 'No live URL configured'}
                          </div>
                          <p className="text-xs m-0 max-w-xs" style={{ color: 'var(--t-ink-3)' }}>
                            {selectedSafeLive
                              ? 'Non-HTTPS links open safely in a new tab instead of embedding.'
                              : 'Edit this project to add its deployed https:// link for live previews.'}
                          </p>
                        </div>
                        {selectedSafeLive ? (
                          <a
                            href={selectedSafeLive}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="h-8 px-3.5 rounded-[7px] text-xs font-medium inline-flex items-center gap-1.5"
                            style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                          >
                            <span>Open in new tab</span>
                            <ExternalLink size={12} strokeWidth={1.5} />
                          </a>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openEditForm(selectedProject)}
                            className="h-8 px-3.5 rounded-[7px] text-xs font-medium cursor-pointer"
                            style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                          >
                            Add live URL
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
