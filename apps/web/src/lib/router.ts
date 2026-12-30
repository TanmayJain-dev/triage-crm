import { BUCKETS } from '@triage/shared';
import type { Bucket, Project } from '@triage/shared';
import type { NavView } from '../components/Sidebar.tsx';

export type AcademicsTab = 'folders' | 'results' | 'attendance';
export type ProjectsTab = 'directory' | 'analytics';
export type ProjectDrawerTab = 'overview' | 'notes' | 'tasks' | 'preview';

export interface RouteFileRef {
  id: string;
  name: string;
  mimeType: string;
  folderPath?: string;
}

export interface AcademicsRouteParams {
  tab: AcademicsTab;
  sem: string | null;
  subj: string | null;
  folder: string | null;
  q: string | null;
}

export interface ProjectsRouteParams {
  projectId: string | null;
  ptab: ProjectsTab;
  dtab: ProjectDrawerTab;
  domain: 'all' | Project['domain'];
}

export interface AppRoute {
  view: NavView;
  bucket: 'all' | Bucket;
  debug: boolean;
  noteId: string | null;
  canvasId: string | null;
  academics: AcademicsRouteParams;
  projects: ProjectsRouteParams;
  file: RouteFileRef | null;
  /** True when pathname was `/` (used to canonicalize `/` -> `/today` safely after boot). */
  isBareRoot?: boolean;
  /** True when pathname wasn't a recognized route. */
  isUnknownPath?: boolean;
}

const VALID_BUCKETS = new Set<string>(BUCKETS);
const VALID_PROJECT_DOMAINS = new Set<string>([
  'all',
  'college',
  'engineering',
  'career',
  'freelance',
  'personal',
]);
const VALID_DRAWER_TABS = new Set<string>(['overview', 'notes', 'tasks', 'preview']);
const DRIVE_FILE_ID_RE = /^[a-zA-Z0-9_-]{8,128}$/;
const MIME_TYPE_RE = /^[a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+$/;

export function defaultAcademicsParams(): AcademicsRouteParams {
  return {
    tab: 'folders',
    sem: null,
    subj: null,
    folder: null,
    q: null,
  };
}

export function defaultProjectsParams(): ProjectsRouteParams {
  return {
    projectId: null,
    ptab: 'directory',
    dtab: 'overview',
    domain: 'all',
  };
}

function safeDecodeSegment(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const decoded = decodeURIComponent(raw).trim();
    if (!decoded || decoded.length > 160 || /[\u0000-\u001f\u007f/]/.test(decoded)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function sanitizeTextParam(raw: string | null, maxLen: number): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!cleaned) return null;
  return cleaned.slice(0, maxLen);
}

function parseFileParams(params: URLSearchParams): RouteFileRef | null {
  const id = params.get('file')?.trim() ?? '';
  if (!DRIVE_FILE_ID_RE.test(id)) return null;
  const name = sanitizeTextParam(params.get('fname'), 200) ?? 'Drive file';
  const rawMime = params.get('fmime')?.trim() ?? '';
  const mimeType = MIME_TYPE_RE.test(rawMime) ? rawMime : inferMimeFromFilename(name);
  const folderPath = sanitizeTextParam(params.get('fpath'), 400) ?? undefined;
  return { id, name, mimeType, folderPath };
}

function inferMimeFromFilename(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.md')) return 'text/markdown';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.csv')) return 'text/csv';
  if (lower.endsWith('.txt')) return 'text/plain';
  return 'application/octet-stream';
}

export function parseRoute(loc: Pick<Location, 'pathname' | 'search'>): AppRoute {
  const rawPath = (loc.pathname || '/').replace(/\/+$/, '') || '/';
  const segments = rawPath === '/' ? [] : rawPath.split('/').filter(Boolean);
  const params = new URLSearchParams(loc.search || '');

  const rawBucket = params.get('bucket')?.trim() ?? '';
  const bucket: 'all' | Bucket = VALID_BUCKETS.has(rawBucket) ? (rawBucket as Bucket) : 'all';
  const debug = params.get('debug') === '1';
  const file = parseFileParams(params);

  let view: NavView = 'today';
  let noteId: string | null = null;
  let canvasId: string | null = null;
  let isBareRoot = false;
  let isUnknownPath = false;
  const academics = defaultAcademicsParams();
  const projects = defaultProjectsParams();

  const first = segments[0]?.toLowerCase() ?? '';
  const second = segments[1];

  if (segments.length === 0) {
    view = 'today';
    isBareRoot = true;
  } else if (first === 'today' && segments.length === 1) {
    view = 'today';
  } else if (first === 'roadmap' && segments.length === 1) {
    view = 'roadmap';
  } else if ((first === 'attention' || first === 'inbox') && segments.length === 1) {
    view = 'attention';
  } else if (first === 'notes' && segments.length <= 2) {
    view = 'notes';
    noteId = safeDecodeSegment(second);
  } else if (first === 'canvas' && segments.length <= 2) {
    view = 'canvas';
    canvasId = safeDecodeSegment(second);
  } else if (first === 'projects' && segments.length <= 2) {
    view = 'projects';
    projects.projectId = safeDecodeSegment(second);
    projects.ptab = params.get('ptab') === 'analytics' ? 'analytics' : 'directory';
    const rawDtab = params.get('dtab') ?? '';
    projects.dtab = VALID_DRAWER_TABS.has(rawDtab) ? (rawDtab as ProjectDrawerTab) : 'overview';
    const rawDomain = params.get('domain') ?? '';
    projects.domain = VALID_PROJECT_DOMAINS.has(rawDomain)
      ? (rawDomain as 'all' | Project['domain'])
      : 'all';
  } else if (first === 'academics' && segments.length <= 2) {
    view = 'academics';
    const sub = second?.toLowerCase();
    if (sub === 'results') {
      academics.tab = 'results';
    } else if (sub === 'attendance') {
      academics.tab = 'attendance';
    } else {
      academics.tab = 'folders';
    }
    if (academics.tab === 'folders') {
      academics.sem = sanitizeTextParam(params.get('sem'), 64);
      academics.subj = sanitizeTextParam(params.get('subj'), 160);
      academics.folder = sanitizeTextParam(params.get('folder'), 400);
    }
    academics.q = sanitizeTextParam(params.get('q'), 200);
  } else {
    view = 'today';
    isUnknownPath = true;
  }

  return {
    view,
    bucket,
    debug,
    noteId,
    canvasId,
    academics,
    projects,
    file: view === 'academics' || view === 'notes' ? file : null,
    isBareRoot,
    isUnknownPath,
  };
}

export function formatRoute(route: AppRoute): string {
  const params = new URLSearchParams();
  let pathname = '/today';

  switch (route.view) {
    case 'today':
      pathname = '/today';
      break;
    case 'roadmap':
      pathname = '/roadmap';
      break;
    case 'attention':
      pathname = '/attention';
      break;
    case 'notes':
      pathname = route.noteId ? `/notes/${encodeURIComponent(route.noteId)}` : '/notes';
      break;
    case 'canvas':
      pathname = route.canvasId ? `/canvas/${encodeURIComponent(route.canvasId)}` : '/canvas';
      break;
    case 'projects':
      pathname = route.projects.projectId
        ? `/projects/${encodeURIComponent(route.projects.projectId)}`
        : '/projects';
      if (route.projects.ptab === 'analytics') {
        params.set('ptab', 'analytics');
      }
      if (route.projects.projectId && route.projects.dtab !== 'overview') {
        params.set('dtab', route.projects.dtab);
      }
      if (route.projects.domain !== 'all') {
        params.set('domain', route.projects.domain);
      }
      break;
    case 'academics':
      pathname = `/academics/${route.academics.tab}`;
      if (route.academics.tab === 'folders') {
        if (route.academics.sem) params.set('sem', route.academics.sem);
        if (route.academics.subj) params.set('subj', route.academics.subj);
        if (route.academics.folder) params.set('folder', route.academics.folder);
      }
      if (route.academics.q) params.set('q', route.academics.q);
      break;
  }

  if (route.bucket !== 'all') {
    params.set('bucket', route.bucket);
  }

  if ((route.view === 'academics' || route.view === 'notes') && route.file && DRIVE_FILE_ID_RE.test(route.file.id)) {
    params.set('file', route.file.id);
    if (route.file.name) params.set('fname', route.file.name.slice(0, 200));
    if (route.file.mimeType && MIME_TYPE_RE.test(route.file.mimeType)) {
      params.set('fmime', route.file.mimeType);
    }
    if (route.file.folderPath) {
      params.set('fpath', route.file.folderPath.slice(0, 400));
    }
  }

  if (route.debug) {
    params.set('debug', '1');
  }

  const search = params.toString();
  return search ? `${pathname}?${search}` : pathname;
}

export function currentUrl(): string {
  if (typeof window === 'undefined') return '/today';
  return `${window.location.pathname}${window.location.search}`;
}

export function pushRoute(route: AppRoute): void {
  if (typeof window === 'undefined') return;
  const nextUrl = formatRoute(route);
  if (currentUrl() === nextUrl) return;
  window.history.pushState({ triageRoute: true }, '', nextUrl);
}

export function replaceRoute(route: AppRoute): void {
  if (typeof window === 'undefined') return;
  const nextUrl = formatRoute(route);
  if (currentUrl() === nextUrl) return;
  window.history.replaceState({ triageRoute: true }, '', nextUrl);
}

export function readStorage(key: string): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

export function writeStorage(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage errors in private/restricted browsers
  }
}
