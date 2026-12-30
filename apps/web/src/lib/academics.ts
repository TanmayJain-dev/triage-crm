/**
 * Typed frontend client for Triage Academics, Drive overwrite/revisions,
 * EduMarshal attendance, GGSIPU ExamWeb results, and hybrid RAG Drive search.
 */

export interface SemesterConfig {
  id: string;
  label: string;
  subtitle?: string;
  subjects: string[];
}

export interface AcademicsConfig {
  rootFolder: string;
  resourceCategories: string[];
  semesters: SemesterConfig[];
}

export interface PortalStatus {
  edumarshal: { configured: boolean; username: string | null };
  examweb: { configured: boolean; username: string | null };
  geminiConfigured: boolean;
}

export interface AttendanceSubject {
  id: string;
  name: string;
  code: string;
  present: number;
  total: number;
  absent: number;
  percentage: number;
  status: 'safe' | 'warning' | 'critical';
  canSkip: number;
  mustAttend: number;
}

export interface AttendanceData {
  roll: string;
  overall: {
    present: number;
    total: number;
    absent: number;
    percentage: number;
    canSkip: number;
    mustAttend: number;
  };
  subjects: AttendanceSubject[];
  updatedAt: string;
  cached?: boolean;
}

export interface ExamResultSubject {
  paperCode: string;
  paperTitle: string;
  credits: number | null;
  internal: string;
  external: string;
  total: number | null;
  grade: string | null;
  gradePoint: number | null;
  examSession: string;
  declaredDate: string;
  passed: boolean | null;
}

export interface InternalMarkRow {
  paperCode: string;
  paperTitle: string;
  credits: number;
  semester: number;
  internal: number;
  maxInternal: number;
  maxTotal: number;
  source?: 'examweb' | 'manual';
}

export interface InternalMarksData {
  available: boolean;
  windowLabel: string;
  semester: number;
  rows: InternalMarkRow[];
  updatedAt: string;
}

export interface ExamResultsData {
  student: {
    rollNumber: string;
    name: string;
    programme: string;
    institution: string;
    batch: string;
  };
  overall: {
    totalCredits: number;
    earnedCredits?: number;
    totalCreditPoints?: number;
    totalMarks?: number;
    maxMarks?: number;
    percentage?: number | null;
    cgpa: number | null;
    division?: string | null;
    backlogCount?: number;
    gradeDistribution?: Record<string, number>;
  };
  semesters: Array<{
    semester: number;
    credits: number;
    totalMarks?: number;
    maxMarks?: number;
    percentage?: number | null;
    sgpa: number | null;
    cumulativeCgpa?: number | null;
    subjects: ExamResultSubject[];
  }>;
  internalMarksAvailable?: boolean;
  internalMarksDebug?: {
    homeHtmlLen: number;
    links: Array<{ label: string; href: string }>;
    forms: Array<{ action: string; method: string; buttons: string[] }>;
    matchedUrl: string | null;
    matchedMethod?: 'GET' | 'POST';
    fetchStatus?: number;
    fetchContentType?: string;
    tableHeaders?: string[];
    rowCount?: number;
    parsedCount: number;
    jsonKeys?: string[];
  };
  updatedAt: string;
}

export interface RagSearchResult {
  fileId: string;
  name: string;
  folderPath: string;
  mimeType: string;
  sizeBytes: number;
  summary: string;
  topics: string[];
  courseCode: string | null;
  docType: string;
  snippet: string;
  score: number;
}

export interface DriveRevision {
  id: string;
  modifiedTime: string;
  size?: string;
  mimeType?: string;
  keepForever?: boolean;
  lastModifyingUser?: { displayName?: string; emailAddress?: string };
}

export async function getAcademicsConfig(): Promise<AcademicsConfig | null> {
  try {
    const res = await fetch('/api/academics/config', { credentials: 'include' });
    if (!res.ok) return null;
    return (await res.json()) as AcademicsConfig;
  } catch {
    return null;
  }
}

export async function saveAcademicsConfig(config: AcademicsConfig): Promise<boolean> {
  try {
    const res = await fetch('/api/academics/config', {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function ensureDriveFolder(
  path: string
): Promise<{ ok: boolean; folderId?: string; error?: string }> {
  try {
    const res = await fetch('/api/academics/folders/ensure', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
    const data = (await res.json().catch(() => ({}))) as { folderId?: string; error?: string };
    if (!res.ok) return { ok: false, error: data.error ?? `HTTP ${res.status}` };
    return { ok: true, folderId: data.folderId };
  } catch {
    return { ok: false, error: 'OFFLINE' };
  }
}

export async function renameDriveFolder(
  path: string,
  newName: string
): Promise<{ ok: boolean; newPath?: string; error?: string }> {
  try {
    const res = await fetch('/api/academics/folders/rename', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, newName }),
    });
    const data = (await res.json().catch(() => ({}))) as { newPath?: string; error?: string };
    if (!res.ok) return { ok: false, error: data.error ?? `HTTP ${res.status}` };
    return { ok: true, newPath: data.newPath };
  } catch {
    return { ok: false, error: 'OFFLINE' };
  }
}

export async function trashDriveFolder(
  path: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch('/api/academics/folders', {
      method: 'DELETE',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) return { ok: false, error: data.error ?? `HTTP ${res.status}` };
    return { ok: true };
  } catch {
    return { ok: false, error: 'OFFLINE' };
  }
}

export async function renameDriveFile(
  fileId: string,
  name: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`/api/drive/files/${encodeURIComponent(fileId)}`, {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    return { ok: true };
  } catch {
    return { ok: false, error: 'OFFLINE' };
  }
}

export async function getPortalStatus(): Promise<PortalStatus | null> {
  try {
    const res = await fetch('/api/academics/portals/status', { credentials: 'include' });
    if (!res.ok) return null;
    return (await res.json()) as PortalStatus;
  } catch {
    return null;
  }
}

export async function savePortalCredentials(
  portal: 'edumarshal' | 'examweb',
  username: string,
  password: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`/api/academics/portals/${portal}/credentials`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: data.error ?? `HTTP ${res.status}` };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'OFFLINE' };
  }
}

export async function clearPortalCredentials(portal: 'edumarshal' | 'examweb'): Promise<boolean> {
  try {
    const res = await fetch(`/api/academics/portals/${portal}/credentials`, {
      method: 'DELETE',
      credentials: 'include',
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchAttendance(
  refresh = false
): Promise<{ ok: boolean; data?: AttendanceData; error?: string }> {
  try {
    const res = await fetch(`/api/academics/attendance${refresh ? '?refresh=1' : ''}`, {
      credentials: 'include',
    });
    const body = (await res.json().catch(() => ({}))) as AttendanceData & { error?: string };
    if (!res.ok) return { ok: false, error: body.error ?? `HTTP ${res.status}` };
    return { ok: true, data: body };
  } catch {
    return { ok: false, error: 'OFFLINE' };
  }
}

export async function fetchCachedResults(): Promise<{
  result: ExamResultsData | null;
  internalMarks: InternalMarksData | null;
}> {
  try {
    const res = await fetch('/api/academics/results', { credentials: 'include' });
    if (!res.ok) return { result: null, internalMarks: null };
    const data = (await res.json()) as {
      result?: ExamResultsData | null;
      internalMarks?: InternalMarksData | null;
    };
    return { result: data.result ?? null, internalMarks: data.internalMarks ?? null };
  } catch {
    return { result: null, internalMarks: null };
  }
}

export async function changeExamWebPassword(input: {
  captcha: string;
  oldPassword: string;
  newPassword: string;
}): Promise<{ ok: boolean; message?: string; error?: string }> {
  try {
    const res = await fetch('/api/academics/examweb/change-password', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
    if (!res.ok) return { ok: false, error: data.error, message: data.message ?? `HTTP ${res.status}` };
    return { ok: true, message: data.message };
  } catch {
    return { ok: false, error: 'OFFLINE', message: 'Network error.' };
  }
}

export async function saveInternalMarks(
  semester: number,
  rows: InternalMarkRow[]
): Promise<{ ok: boolean; internalMarks?: InternalMarksData }> {
  try {
    const res = await fetch('/api/academics/internal-marks', {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ semester, rows }),
    });
    if (!res.ok) return { ok: false };
    const data = (await res.json()) as { internalMarks?: InternalMarksData };
    return { ok: true, internalMarks: data.internalMarks };
  } catch {
    return { ok: false };
  }
}

export async function startExamWebCaptcha(): Promise<{
  ok: boolean;
  captchaDataUrl?: string;
  error?: string;
}> {
  try {
    const res = await fetch('/api/academics/examweb/captcha', {
      method: 'POST',
      credentials: 'include',
    });
    const data = (await res.json().catch(() => ({}))) as { captchaDataUrl?: string; error?: string };
    if (!res.ok) return { ok: false, error: data.error ?? `HTTP ${res.status}` };
    return { ok: true, captchaDataUrl: data.captchaDataUrl };
  } catch {
    return { ok: false, error: 'OFFLINE' };
  }
}

export async function submitExamWebCaptcha(input: {
  captcha: string;
  username?: string;
  password?: string;
}): Promise<{
  ok: boolean;
  result?: ExamResultsData;
  internalMarks?: InternalMarksData | null;
  error?: string;
  message?: string;
}> {
  try {
    const res = await fetch('/api/academics/examweb/fetch', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const data = (await res.json().catch(() => ({}))) as {
      result?: ExamResultsData;
      internalMarks?: InternalMarksData | null;
      error?: string;
      message?: string;
    };
    if (!res.ok) return { ok: false, error: data.error ?? `HTTP ${res.status}`, message: data.message };
    return { ok: true, result: data.result, internalMarks: data.internalMarks ?? null };
  } catch {
    return { ok: false, error: 'OFFLINE' };
  }
}

export async function indexDriveFile(input: {
  fileId: string;
  name: string;
  folderPath: string;
  mimeType: string;
  sizeBytes: number;
  modifiedTime?: string | null;
}): Promise<{ ok: boolean; summary?: string; ocrPending?: boolean; reason?: string }> {
  try {
    const res = await fetch('/api/academics/index-file', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!res.ok) return { ok: false, reason: `HTTP ${res.status}` };
    return (await res.json()) as {
      ok: boolean;
      summary?: string;
      ocrPending?: boolean;
      reason?: string;
    };
  } catch {
    return { ok: false, reason: 'OFFLINE' };
  }
}

export async function searchAcademicsRag(query: string): Promise<RagSearchResult[]> {
  try {
    const res = await fetch(`/api/academics/search?q=${encodeURIComponent(query)}`, {
      credentials: 'include',
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: RagSearchResult[] };
    return data.results ?? [];
  } catch {
    return [];
  }
}

export async function getIndexStats(): Promise<{
  totalIndexed: number;
  ocrIndexed: number;
  geminiConfigured: boolean;
} | null> {
  try {
    const res = await fetch('/api/academics/index-stats', { credentials: 'include' });
    if (!res.ok) return null;
    return (await res.json()) as {
      totalIndexed: number;
      ocrIndexed: number;
      geminiConfigured: boolean;
    };
  } catch {
    return null;
  }
}

export async function overwriteDriveFileContent(
  fileId: string,
  data: Blob | ArrayBuffer | string,
  mimeType: string
): Promise<{ ok: boolean; modifiedTime?: string; size?: string; error?: string }> {
  try {
    const res = await fetch(`/api/drive/files/${encodeURIComponent(fileId)}/content`, {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': mimeType },
      body: data,
    });
    const json = (await res.json().catch(() => ({}))) as {
      modifiedTime?: string;
      size?: string;
      error?: string;
    };
    if (!res.ok) return { ok: false, error: json.error ?? `HTTP ${res.status}` };
    return { ok: true, modifiedTime: json.modifiedTime, size: json.size };
  } catch {
    return { ok: false, error: 'OFFLINE' };
  }
}

export async function listDriveRevisions(fileId: string): Promise<DriveRevision[]> {
  try {
    const res = await fetch(`/api/drive/files/${encodeURIComponent(fileId)}/revisions`, {
      credentials: 'include',
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { revisions?: DriveRevision[] };
    return data.revisions ?? [];
  } catch {
    return [];
  }
}

export async function restoreDriveRevision(
  fileId: string,
  revId: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(
      `/api/drive/files/${encodeURIComponent(fileId)}/revisions/${encodeURIComponent(revId)}/restore`,
      { method: 'POST', credentials: 'include' }
    );
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    return { ok: true };
  } catch {
    return { ok: false, error: 'OFFLINE' };
  }
}
