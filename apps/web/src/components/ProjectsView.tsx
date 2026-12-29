import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Activity,
  ExternalLink,
  FolderPlus,
  LayoutGrid,
  List,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { safeExternalUrl } from '@triage/shared';
import type { Item, Project } from '@triage/shared';

type ProjectsTab = 'directory' | 'analytics';

interface ProjectsViewProps {
  projects: Project[];
  items: Item[];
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
}

const DOMAINS: Array<'all' | Project['domain']> = [
  'all',
  'college',
  'engineering',
  'career',
  'freelance',
  'personal',
];

function statusColor(status: Project['status']): string {
  if (status === 'shipped') return 'var(--t-ok)';
  if (status === 'active') return 'var(--t-status-active)';
  if (status === 'paused') return 'var(--t-warn)';
  return 'var(--t-ink-3)';
}

export function ProjectsView({
  projects,
  items,
  onCreateProject,
  onUpdateProject,
  onDeleteProject,
  onImportStarterRepos,
}: ProjectsViewProps) {
  const [tab, setTab] = useState<ProjectsTab>('directory');
  const [domainFilter, setDomainFilter] = useState<'all' | Project['domain']>('all');
  const [layout, setLayout] = useState<'table' | 'grid'>('table');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Project | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  const [name, setName] = useState('');
  const [domain, setDomain] = useState<Project['domain']>('engineering');
  const [repoUrl, setRepoUrl] = useState('');
  const [liveUrl, setLiveUrl] = useState('');
  const [status, setStatus] = useState<Project['status']>('active');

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

  const activeProjects = useMemo(
    () =>
      projects.filter(
        (p) => !p.deletedAt && (domainFilter === 'all' || p.domain === domainFilter)
      ),
    [projects, domainFilter]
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

          {formOpen && (
            <form
              onSubmit={handleSubmit}
              className="rounded-[8px] p-4 space-y-3 specular-top"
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
                  className="p-1 cursor-pointer"
                  style={{ color: 'var(--t-ink-3)' }}
                >
                  <X size={14} strokeWidth={1.5} />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <input
                  type="text"
                  required
                  placeholder="Project name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="h-8 px-2.5 rounded-[6px]"
                  style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
                />
                <select
                  value={domain}
                  onChange={(e) => setDomain(e.target.value as Project['domain'])}
                  className="h-8 px-2.5 rounded-[6px]"
                  style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
                >
                  <option value="college">College</option>
                  <option value="engineering">Engineering</option>
                  <option value="career">Career</option>
                  <option value="freelance">Freelance</option>
                  <option value="personal">Personal</option>
                </select>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as Project['status'])}
                  className="h-8 px-2.5 rounded-[6px]"
                  style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
                >
                  <option value="active">Active</option>
                  <option value="paused">Paused</option>
                  <option value="shipped">Shipped</option>
                  <option value="archived">Archived</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <input
                  type="url"
                  placeholder="GitHub repository URL (https://...)"
                  value={repoUrl}
                  onChange={(e) => setRepoUrl(e.target.value)}
                  className="h-8 px-2.5 rounded-[6px] font-mono-num"
                  style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
                />
                <input
                  type="url"
                  placeholder="Live URL (https://...)"
                  value={liveUrl}
                  onChange={(e) => setLiveUrl(e.target.value)}
                  className="h-8 px-2.5 rounded-[6px] font-mono-num"
                  style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
                />
              </div>

              <div className="flex justify-end gap-2">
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
            </form>
          )}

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
                  const confirming = confirmDeleteId === project.id;

                  return (
                    <div
                      key={project.id}
                      className="group grid grid-cols-12 py-2.5 px-2 text-[13px] items-center row-hover"
                      style={{ borderBottom: '1px solid var(--t-line)' }}
                    >
                      <span className="col-span-3 font-medium truncate pr-2">{project.name}</span>
                      <span className="col-span-2 text-xs capitalize" style={{ color: 'var(--t-ink-2)' }}>
                        {project.domain}
                      </span>
                      <span className="col-span-3 text-xs font-mono-num truncate pr-2">
                        {safeRepo ? (
                          <a
                            href={safeRepo}
                            target="_blank"
                            rel="noreferrer noopener"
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
                      <span className="col-span-1 flex items-center justify-end gap-1.5">
                        {safeLive && (
                          <a
                            href={safeLive}
                            target="_blank"
                            rel="noreferrer noopener"
                            style={{ color: 'var(--t-ink-2)' }}
                            title={`Open ${project.name}`}
                          >
                            <ExternalLink size={13} strokeWidth={1.5} />
                          </a>
                        )}
                        {confirming ? (
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteProject(project);
                              setConfirmDeleteId(null);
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
                              className="opacity-0 group-hover:opacity-100 focus:opacity-100 cursor-pointer"
                              title="Edit project"
                            >
                              <Pencil size={13} strokeWidth={1.5} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(project.id)}
                              style={{ color: 'var(--t-ink-3)' }}
                              className="opacity-0 group-hover:opacity-100 focus:opacity-100 cursor-pointer"
                              title="Delete project"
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
                return (
                  <div
                    key={project.id}
                    className="group rounded-[8px] p-4 space-y-3 specular-top"
                    style={{
                      backgroundColor: 'var(--t-elevated)',
                      border: '1px solid var(--t-line)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[14px] font-medium truncate">{project.name}</div>
                        <div className="text-xs capitalize" style={{ color: statusColor(project.status) }}>
                          {project.domain} · {project.status} · {openCount} open
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditForm(project)}
                          style={{ color: 'var(--t-ink-3)' }}
                          className="cursor-pointer"
                        >
                          <Pencil size={13} strokeWidth={1.5} />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteProject(project)}
                          style={{ color: 'var(--t-ink-3)' }}
                          className="cursor-pointer"
                        >
                          <Trash2 size={13} strokeWidth={1.5} />
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 text-xs font-mono-num">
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
                        <a
                          href={safeLive}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="flex items-center gap-1 hover:underline"
                          style={{ color: 'var(--t-ink-1)' }}
                        >
                          <span>Live</span>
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
    </div>
  );
}
