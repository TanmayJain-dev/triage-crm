import { ExternalLink } from 'lucide-react';
import type { Project } from '@triage/shared';

interface ProjectsViewProps {
  projects: Project[];
}

export function ProjectsView({ projects }: ProjectsViewProps) {
  const active = projects.filter((p) => !p.deletedAt);

  return (
    <div className="px-6 py-4 space-y-4">
      <div className="flex items-center justify-between text-xs" style={{ color: 'var(--t-ink-3)' }}>
        <span>Showing {active.length} active repositories across college, engineering, and career</span>
        <span className="font-mono-num">GitHub · Vercel · TJStats</span>
      </div>

      <div style={{ borderTop: '1px solid var(--t-line)' }}>
        <div
          className="grid grid-cols-12 py-2.5 px-2 text-xs font-medium"
          style={{ borderBottom: '1px solid var(--t-line)', color: 'var(--t-ink-3)' }}
        >
          <span className="col-span-3">Project</span>
          <span className="col-span-2">Domain</span>
          <span className="col-span-4">Repository</span>
          <span className="col-span-2">Status</span>
          <span className="col-span-1 text-right">Links</span>
        </div>

        {active.map((project) => {
          const repoLabel = project.repoUrl
            ? project.repoUrl.replace(/^https?:\/\/github\.com\//, '')
            : project.localPath ?? project.slug;

          return (
            <div
              key={project.id}
              className="grid grid-cols-12 py-2.5 px-2 text-[13px] items-center"
              style={{ borderBottom: '1px solid var(--t-line)' }}
            >
              <span className="col-span-3 font-medium truncate">{project.name}</span>
              <span className="col-span-2 text-xs capitalize" style={{ color: 'var(--t-ink-2)' }}>
                {project.domain}
              </span>
              <span
                className="col-span-4 text-xs font-mono-num truncate pr-2"
                style={{ color: 'var(--t-ink-3)' }}
              >
                {project.repoUrl ? (
                  <a
                    href={project.repoUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="hover:underline underline-offset-2"
                    style={{ color: 'var(--t-ink-2)' }}
                  >
                    {repoLabel}
                  </a>
                ) : (
                  repoLabel
                )}
              </span>
              <span
                className="col-span-2 text-xs font-mono-num capitalize"
                style={{
                  color:
                    project.status === 'shipped' || project.status === 'active'
                      ? 'var(--t-ok)'
                      : 'var(--t-ink-3)',
                }}
              >
                {project.status}
              </span>
              <span className="col-span-1 flex justify-end gap-1.5">
                {project.liveUrl && (
                  <a
                    href={project.liveUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    style={{ color: 'var(--t-accent-text)' }}
                    title={`Open ${project.name}`}
                    aria-label={`Open ${project.name}`}
                  >
                    <ExternalLink size={14} strokeWidth={1.5} />
                  </a>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
