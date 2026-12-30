import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Archive,
  ArrowLeft,
  Award,
  BookOpen,
  CalendarCheck,
  ChevronRight,
  Code2,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  Folder,
  FolderOpen,
  GraduationCap,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Loader2,
  Music,
  Pencil,
  Plus,
  RefreshCw,
  ScrollText,
  Search,
  Sparkles,
  Trash2,
  Trophy,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { formatRelativeTime } from '@triage/shared';
import { listDriveFiles, startDriveConnect, uploadFileToDrive, getDriveStatus } from '../lib/drive.ts';
import type { DriveFileSummary } from '../lib/drive.ts';
import {
  ensureDriveFolder,
  fetchAttendance,
  fetchCachedResults,
  getAcademicsConfig,
  getIndexStats,
  getPortalStatus,
  indexDriveFile,
  renameDriveFile,
  renameDriveFolder,
  saveAcademicsConfig,
  savePortalCredentials,
  searchAcademicsRag,
  startExamWebCaptcha,
  submitExamWebCaptcha,
  trashDriveFolder,
} from '../lib/academics.ts';
import type {
  AcademicsConfig,
  AttendanceData,
  ExamResultsData,
  PortalStatus,
  RagSearchResult,
  SemesterConfig,
} from '../lib/academics.ts';
import type { ViewableDriveFile } from './UniversalFileViewer.tsx';
import { TRIAGE_EASE, VIEW_TRANSITION } from '../lib/motion.ts';

const UniversalFileViewer = lazy(() => import('./UniversalFileViewer.tsx'));

interface AcademicsViewProps {
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error' | 'warn') => void;
}

type RouteState =
  | { kind: 'root' }
  | { kind: 'semester'; semesterId: string }
  | { kind: 'subject'; semesterId: string; subject: string }
  | { kind: 'folder'; path: string; title: string; parent: { kind: 'root' } | { kind: 'subject'; semesterId: string; subject: string } }
  | { kind: 'attendance' }
  | { kind: 'results' };

const FALLBACK_CONFIG: AcademicsConfig = {
  rootFolder: 'Triage/Academics',
  resourceCategories: ['Syllabus', 'Notes', 'PYQs', 'Assignments', 'Labs', 'Videos', 'Misc'],
  semesters: [
    {
      id: 'sem-1',
      label: 'Semester 1',
      subtitle: 'Foundation',
      subjects: [
        'Applied Chemistry',
        'Applied Mathematics I',
        'Applied Physics I',
        'Electrical Science',
        'Manufacturing Processes',
        'Workshop Practice',
      ],
    },
    {
      id: 'sem-2',
      label: 'Semester 2',
      subtitle: 'Core Basics',
      subjects: [
        'Applied Mathematics II',
        'Applied Physics II',
        'Communication Skills',
        'Engineering Mechanics',
        'Environmental Studies',
        'Programming in C',
      ],
    },
    {
      id: 'sem-3',
      label: 'Semester 3',
      subtitle: 'Active · B.Tech CSE',
      subjects: [
        'Computational Methods',
        'Data Structures',
        'Digital Logic and Circuit Design',
        'Discrete Mathematics',
        'Object Oriented Programming',
        'Events & Visits',
        'Templates & Guidelines',
      ],
    },
  ],
};

function formatBytes(raw?: string | number): string {
  const n = Number(raw ?? 0);
  if (!n || n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function getFileIcon(name: string, mimeType: string) {
  const lower = name.toLowerCase();
  if (mimeType.startsWith('video/') || /\.(mp4|webm|mov|mkv|m4v)$/.test(lower)) return Video;
  if (mimeType.startsWith('audio/') || /\.(mp3|m4a|wav|ogg)$/.test(lower)) return Music;
  if (mimeType.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/.test(lower)) return ImageIcon;
  if (/\.(zip|tar|gz)$/.test(lower)) return Archive;
  if (/\.(xlsx?|csv)$/.test(lower)) return FileSpreadsheet;
  if (/\.(py|ts|tsx|js|c|cpp|java|sql|json|html|css)$/.test(lower)) return Code2;
  return FileText;
}

function getCategoryIcon(cat: string) {
  const c = cat.toLowerCase();
  if (c.includes('syllabus')) return ScrollText;
  if (c.includes('note')) return BookOpen;
  if (c.includes('pyq')) return Layers;
  if (c.includes('assign')) return CalendarCheck;
  if (c.includes('lab')) return FlaskConical;
  if (c.includes('video')) return Video;
  return FolderOpen;
}

/** Safe React highlight renderer for Postgres ts_headline `<b>...</b>` snippets (ZERO innerHTML). */
function HighlightedSnippet({ text }: { text: string }) {
  const parts = useMemo(() => {
    const out: Array<{ match: boolean; value: string }> = [];
    const clean = text.replace(/<\/?(?!b\b)[a-z0-9]+[^>]*>/gi, '');
    const regex = /<b>([\s\S]*?)<\/b>/gi;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(clean)) !== null) {
      if (m.index > last) out.push({ match: false, value: clean.slice(last, m.index) });
      out.push({ match: true, value: m[1] ?? '' });
      last = regex.lastIndex;
    }
    if (last < clean.length) out.push({ match: false, value: clean.slice(last) });
    return out;
  }, [text]);

  return (
    <span className="text-xs leading-relaxed" style={{ color: 'var(--t-ink-2)' }}>
      {parts.map((p, i) =>
        p.match ? (
          <mark
            key={i}
            className="rounded-[3px] px-0.5 font-medium"
            style={{ backgroundColor: 'rgba(200,169,110,0.22)', color: 'var(--t-ink-1)' }}
          >
            {p.value}
          </mark>
        ) : (
          <span key={i}>{p.value}</span>
        )
      )}
    </span>
  );
}

export function AcademicsView({ onNotify }: AcademicsViewProps) {
  const [config, setConfig] = useState<AcademicsConfig>(FALLBACK_CONFIG);
  const [route, setRoute] = useState<RouteState>({ kind: 'root' });
  const [driveConnected, setDriveConnected] = useState<boolean | null>(null);
  const [portalStatus, setPortalStatus] = useState<PortalStatus | null>(null);
  const [indexStats, setIndexStats] = useState<{ totalIndexed: number; ocrIndexed: number; geminiConfigured: boolean } | null>(null);

  // RAG search
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<RagSearchResult[] | null>(null);

  // Active folder state
  const [folderId, setFolderId] = useState<string | null>(null);
  const [folderFiles, setFolderFiles] = useState<DriveFileSummary[]>([]);
  const [folderLoading, setFolderLoading] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [indexingFolder, setIndexingFolder] = useState(false);
  const [draggingOver, setDraggingOver] = useState(false);
  const [trashConfirmId, setTrashConfirmId] = useState<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  // Viewer
  const [activeFile, setActiveFile] = useState<ViewableDriveFile | null>(null);

  // Add / rename / delete semester, subject, category, and file inline state
  const [addingSemester, setAddingSemester] = useState(false);
  const [newSemLabel, setNewSemLabel] = useState('');
  const [editingSemId, setEditingSemId] = useState<string | null>(null);
  const [editSemLabel, setEditSemLabel] = useState('');
  const [editSemSubtitle, setEditSemSubtitle] = useState('');
  const [confirmDeleteSemId, setConfirmDeleteSemId] = useState<string | null>(null);

  const [addingSubject, setAddingSubject] = useState(false);
  const [newSubjectName, setNewSubjectName] = useState('');
  const [editingSubject, setEditingSubject] = useState<string | null>(null);
  const [editSubjectName, setEditSubjectName] = useState('');
  const [confirmDeleteSubject, setConfirmDeleteSubject] = useState<string | null>(null);

  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [editingCategory, setEditingCategory] = useState<string | null>(null);
  const [editCategoryName, setEditCategoryName] = useState('');
  const [confirmDeleteCategory, setConfirmDeleteCategory] = useState<string | null>(null);

  const [editingFileId, setEditingFileId] = useState<string | null>(null);
  const [editFileName, setEditFileName] = useState('');

  // Attendance
  const [attendance, setAttendance] = useState<AttendanceData | null>(null);
  const [attLoading, setAttLoading] = useState(false);
  const [attError, setAttError] = useState<string | null>(null);
  const [emUser, setEmUser] = useState('');
  const [emPass, setEmPass] = useState('');
  const [emSaving, setEmSaving] = useState(false);

  // Results + Human-solved CAPTCHA modal
  const [results, setResults] = useState<ExamResultsData | null>(null);
  const [captchaOpen, setCaptchaOpen] = useState(false);
  const [captchaImg, setCaptchaImg] = useState<string | null>(null);
  const [captchaInput, setCaptchaInput] = useState('');
  const [captchaLoading, setCaptchaLoading] = useState(false);
  const [captchaSubmitting, setCaptchaSubmitting] = useState(false);
  const [captchaError, setCaptchaError] = useState<string | null>(null);
  const [ewUser, setEwUser] = useState('');
  const [ewPass, setEwPass] = useState('');
  const [ewSaving, setEwSaving] = useState(false);
  const [showEwCredOverride, setShowEwCredOverride] = useState(false);
  const [expandedSem, setExpandedSem] = useState<number | null>(null);

  // Boot fetch
  useEffect(() => {
    void Promise.all([
      getAcademicsConfig(),
      getDriveStatus(),
      getPortalStatus(),
      getIndexStats(),
      fetchCachedResults(),
    ]).then(([cfg, drv, portals, stats, cachedRes]) => {
      if (cfg && Array.isArray(cfg.semesters) && cfg.semesters.length > 0) setConfig(cfg);
      setDriveConnected(drv.connected);
      setPortalStatus(portals);
      setIndexStats(stats);
      if (cachedRes) {
        setResults(cachedRes);
        const latest = cachedRes.semesters[cachedRes.semesters.length - 1];
        if (latest) setExpandedSem(latest.semester);
      }
      if (portals?.edumarshal.configured) {
        void fetchAttendance(false).then((r) => {
          if (r.ok && r.data) setAttendance(r.data);
        });
      }
    });
  }, []);

  // Load Drive folder whenever route enters a folder
  const loadFolder = useCallback(async (path: string) => {
    setFolderLoading(true);
    setFolderError(null);
    setFolderFiles([]);
    setFolderId(null);
    setTrashConfirmId(null);

    const ensured = await ensureDriveFolder(path);
    if (!ensured.ok || !ensured.folderId) {
      setFolderLoading(false);
      setFolderError(
        ensured.error === 'DRIVE_NOT_CONNECTED'
          ? 'Connect Google Drive to browse and upload files here.'
          : 'Could not open this folder on Google Drive.'
      );
      return;
    }

    setFolderId(ensured.folderId);
    const listed = await listDriveFiles({ folderId: ensured.folderId, pageSize: 50 });
    setFolderLoading(false);
    if (!listed.ok) {
      setFolderError(listed.error ?? 'Could not list files in this folder.');
      return;
    }
    setFolderFiles(listed.files.filter((f) => f.mimeType !== 'application/vnd.google-apps.folder'));
  }, []);

  useEffect(() => {
    if (route.kind === 'folder') {
      void loadFolder(route.path);
    }
  }, [route, loadFolder]);

  // RAG search handler
  const runSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }
    setSearching(true);
    const found = await searchAcademicsRag(q);
    setSearchResults(found);
    setSearching(false);
  };

  // Upload files into current folder & immediately index for RAG search
  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || route.kind !== 'folder') return;
    setUploading(true);
    const files = Array.from(fileList);
    let okCount = 0;
    for (const file of files) {
      try {
        const uploaded = await uploadFileToDrive(file, {
          folderId: folderId ?? undefined,
          folderPath: route.path,
        });
        okCount += 1;
        void indexDriveFile({
          fileId: uploaded.driveFileId,
          name: uploaded.name,
          folderPath: route.path,
          mimeType: uploaded.mimeType,
          sizeBytes: uploaded.sizeBytes,
          modifiedTime: uploaded.modifiedTime,
        }).then(() => {
          void getIndexStats().then(setIndexStats);
        });
      } catch {
        onNotify?.(`Failed to upload ${file.name}.`, 'error');
      }
    }
    setUploading(false);
    if (okCount > 0) {
      onNotify?.(`Uploaded ${okCount} file${okCount === 1 ? '' : 's'} & queued search index.`, 'success');
      await loadFolder(route.path);
    }
  };

  const handleIndexCurrentFolder = async () => {
    if (route.kind !== 'folder' || folderFiles.length === 0) return;
    setIndexingFolder(true);
    let pendingOcr = 0;
    for (const f of folderFiles) {
      const res = await indexDriveFile({
        fileId: f.id,
        name: f.name,
        folderPath: route.path,
        mimeType: f.mimeType,
        sizeBytes: Number(f.size ?? 0),
        modifiedTime: f.modifiedTime ?? null,
      });
      if (res.ocrPending && res.reason === 'GEMINI_NOT_CONFIGURED') pendingOcr += 1;
    }
    setIndexingFolder(false);
    void getIndexStats().then(setIndexStats);
    if (pendingOcr > 0) {
      onNotify?.(
        `Indexed ${folderFiles.length} file names. Add GEMINI_API_KEY on Worker for scanned PDF/image OCR.`,
        'info'
      );
    } else {
      onNotify?.(`Indexed ${folderFiles.length} files for contextual search.`, 'success');
    }
  };

  const handleTrashFile = async (fileId: string) => {
    const res = await fetch(`/api/drive/files/${encodeURIComponent(fileId)}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    if (!res.ok) {
      onNotify?.('Could not move file to Trash.', 'error');
      return;
    }
    setTrashConfirmId(null);
    setFolderFiles((prev) => prev.filter((f) => f.id !== fileId));
    onNotify?.('Moved to Google Drive Trash.', 'info');
  };

  // Add Semester / Subject
  const handleAddSemester = async () => {
    const label = newSemLabel.trim();
    if (!label) return;
    const id = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32) || `sem-${Date.now()}`;
    if (config.semesters.some((s) => s.id === id)) {
      onNotify?.('That semester already exists.', 'warn');
      return;
    }
    const next: AcademicsConfig = {
      ...config,
      semesters: [...config.semesters, { id, label, subtitle: 'Custom', subjects: [] }],
    };
    setConfig(next);
    setNewSemLabel('');
    setAddingSemester(false);
    await saveAcademicsConfig(next);
  };

  const handleAddSubject = async (semester: SemesterConfig) => {
    const name = newSubjectName.trim();
    if (!name) return;
    if (semester.subjects.some((s) => s.toLowerCase() === name.toLowerCase())) {
      onNotify?.('Subject already exists in this semester.', 'warn');
      return;
    }
    const next: AcademicsConfig = {
      ...config,
      semesters: config.semesters.map((s) =>
        s.id === semester.id ? { ...s, subjects: [...s.subjects, name] } : s
      ),
    };
    setConfig(next);
    setNewSubjectName('');
    setAddingSubject(false);
    await saveAcademicsConfig(next);
  };

  const handleRenameSemester = async (sem: SemesterConfig) => {
    const nextLabel = editSemLabel.trim();
    const nextSubtitle = editSemSubtitle.trim();
    if (!nextLabel) return;
    const oldFolder = `${config.rootFolder}/${sem.label.replace('Semester ', 'Sem ')}`;
    const newFolderName = nextLabel.replace('Semester ', 'Sem ');
    if (nextLabel !== sem.label && driveConnected) {
      await renameDriveFolder(oldFolder, newFolderName);
    }
    const next: AcademicsConfig = {
      ...config,
      semesters: config.semesters.map((s) =>
        s.id === sem.id ? { ...s, label: nextLabel, subtitle: nextSubtitle || undefined } : s
      ),
    };
    setConfig(next);
    setEditingSemId(null);
    await saveAcademicsConfig(next);
    onNotify?.(`Renamed to ${nextLabel}.`, 'success');
  };

  const handleDeleteSemester = async (sem: SemesterConfig) => {
    const folderPath = `${config.rootFolder}/${sem.label.replace('Semester ', 'Sem ')}`;
    const next: AcademicsConfig = {
      ...config,
      semesters: config.semesters.filter((s) => s.id !== sem.id),
    };
    setConfig(next);
    setConfirmDeleteSemId(null);
    await saveAcademicsConfig(next);
    if (driveConnected) {
      await trashDriveFolder(folderPath);
    }
    onNotify?.(`Removed ${sem.label} (Drive folder moved to Trash if present).`, 'info');
  };

  const handleRenameSubject = async (semester: SemesterConfig, oldName: string) => {
    const nextName = editSubjectName.trim();
    if (!nextName || nextName === oldName) {
      setEditingSubject(null);
      return;
    }
    if (semester.subjects.some((s) => s.toLowerCase() === nextName.toLowerCase())) {
      onNotify?.('A subject with that name already exists.', 'warn');
      return;
    }
    const oldPath = `${config.rootFolder}/${semester.label.replace('Semester ', 'Sem ')}/${oldName}`;
    const next: AcademicsConfig = {
      ...config,
      semesters: config.semesters.map((s) =>
        s.id === semester.id
          ? { ...s, subjects: s.subjects.map((subj) => (subj === oldName ? nextName : subj)) }
          : s
      ),
    };
    setConfig(next);
    setEditingSubject(null);
    await saveAcademicsConfig(next);
    if (driveConnected) {
      const r = await renameDriveFolder(oldPath, nextName);
      if (!r.ok) {
        onNotify?.('Renamed locally; Drive folder could not be renamed yet.', 'warn');
        return;
      }
    }
    onNotify?.(`Renamed to ${nextName}.`, 'success');
  };

  const handleDeleteSubject = async (semester: SemesterConfig, subjName: string) => {
    const folderPath = `${config.rootFolder}/${semester.label.replace('Semester ', 'Sem ')}/${subjName}`;
    const next: AcademicsConfig = {
      ...config,
      semesters: config.semesters.map((s) =>
        s.id === semester.id ? { ...s, subjects: s.subjects.filter((subj) => subj !== subjName) } : s
      ),
    };
    setConfig(next);
    setConfirmDeleteSubject(null);
    await saveAcademicsConfig(next);
    if (driveConnected) {
      await trashDriveFolder(folderPath);
    }
    onNotify?.(`Removed ${subjName} (Drive folder moved to Trash if present).`, 'info');
  };

  const handleAddCategory = async () => {
    const name = newCategoryName.trim();
    if (!name) return;
    if (config.resourceCategories.some((c) => c.toLowerCase() === name.toLowerCase())) {
      onNotify?.('Folder category already exists.', 'warn');
      return;
    }
    const next: AcademicsConfig = {
      ...config,
      resourceCategories: [...config.resourceCategories, name],
    };
    setConfig(next);
    setNewCategoryName('');
    setAddingCategory(false);
    await saveAcademicsConfig(next);
    onNotify?.(`Added ${name} folder.`, 'success');
  };

  const handleRenameCategory = async (semester: SemesterConfig, subject: string, oldCat: string) => {
    const nextCat = editCategoryName.trim();
    if (!nextCat || nextCat === oldCat) {
      setEditingCategory(null);
      return;
    }
    if (config.resourceCategories.some((c) => c.toLowerCase() === nextCat.toLowerCase())) {
      onNotify?.('That folder name already exists.', 'warn');
      return;
    }
    const oldPath = `${config.rootFolder}/${semester.label.replace('Semester ', 'Sem ')}/${subject}/${oldCat}`;
    const next: AcademicsConfig = {
      ...config,
      resourceCategories: config.resourceCategories.map((c) => (c === oldCat ? nextCat : c)),
    };
    setConfig(next);
    setEditingCategory(null);
    await saveAcademicsConfig(next);
    if (driveConnected) {
      await renameDriveFolder(oldPath, nextCat);
    }
    onNotify?.(`Renamed folder to ${nextCat}.`, 'success');
  };

  const handleDeleteCategory = async (semester: SemesterConfig, subject: string, cat: string) => {
    const folderPath = `${config.rootFolder}/${semester.label.replace('Semester ', 'Sem ')}/${subject}/${cat}`;
    const next: AcademicsConfig = {
      ...config,
      resourceCategories: config.resourceCategories.filter((c) => c !== cat),
    };
    setConfig(next);
    setConfirmDeleteCategory(null);
    await saveAcademicsConfig(next);
    if (driveConnected) {
      await trashDriveFolder(folderPath);
    }
    onNotify?.(`Removed ${cat} folder (Drive folder moved to Trash if present).`, 'info');
  };

  const handleRenameFile = async (fileId: string) => {
    const nextName = editFileName.trim();
    if (!nextName) {
      setEditingFileId(null);
      return;
    }
    const res = await renameDriveFile(fileId, nextName);
    if (!res.ok) {
      onNotify?.('Could not rename file on Drive.', 'error');
      return;
    }
    setFolderFiles((prev) => prev.map((f) => (f.id === fileId ? { ...f, name: nextName } : f)));
    setEditingFileId(null);
    onNotify?.(`Renamed to ${nextName}.`, 'success');
  };

  // EduMarshal
  const handleSaveEduMarshal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emUser.trim() || !emPass) return;
    setEmSaving(true);
    setAttError(null);
    const saved = await savePortalCredentials('edumarshal', emUser.trim(), emPass);
    setEmSaving(false);
    if (!saved.ok) {
      setAttError('Could not save EduMarshal credentials securely.');
      return;
    }
    setEmPass('');
    setPortalStatus((prev) => ({
      edumarshal: { configured: true, username: emUser.trim() },
      examweb: prev?.examweb ?? { configured: false, username: null },
      geminiConfigured: prev?.geminiConfigured ?? false,
    }));
    onNotify?.('EduMarshal credentials encrypted & saved.', 'success');
    await handleRefreshAttendance();
  };

  const handleRefreshAttendance = async () => {
    setAttLoading(true);
    setAttError(null);
    const res = await fetchAttendance(true);
    setAttLoading(false);
    if (!res.ok || !res.data) {
      setAttError(
        res.error === 'EDUMARSHAL_NOT_CONFIGURED'
          ? 'Save your EduMarshal roll number and password below.'
          : res.error === 'EDUMARSHAL_LOGIN_FAILED'
            ? 'EduMarshal rejected those credentials.'
            : 'Could not reach EduMarshal right now.'
      );
      return;
    }
    setAttendance(res.data);
  };

  // ExamWeb Results (strictly human-typed CAPTCHA!)
  const openResultsCaptchaModal = async () => {
    setCaptchaOpen(true);
    setCaptchaError(null);
    setCaptchaInput('');
    setCaptchaImg(null);
    setShowEwCredOverride(false);
    setCaptchaLoading(true);
    const res = await startExamWebCaptcha();
    setCaptchaLoading(false);
    if (!res.ok || !res.captchaDataUrl) {
      if (res.error === 'EXAMWEB_RATE_LIMITED') {
        setCaptchaError('ExamWeb paused rapid requests. Wait ~15 seconds and tap reload.');
      } else if (res.error === 'EXAMWEB_CAPTCHA_FAILED' || res.error === 'EXAMWEB_CAPTCHA_NOT_IMAGE') {
        setCaptchaError('GGSIPU ExamWeb rejected the CAPTCHA request. Tap reload to retry.');
      } else if (res.error === 'EXAMWEB_NO_SESSION') {
        setCaptchaError('Could not start an ExamWeb session right now. Tap reload.');
      } else {
        setCaptchaError('Could not reach GGSIPU ExamWeb right now. Check connection and retry.');
      }
      return;
    }
    setCaptchaImg(res.captchaDataUrl);
  };

  const handleSaveExamWebCreds = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ewUser.trim() || !ewPass) return;
    setEwSaving(true);
    const res = await savePortalCredentials('examweb', ewUser.trim(), ewPass);
    setEwSaving(false);
    if (!res.ok) {
      onNotify?.('Could not save ExamWeb credentials.', 'error');
      return;
    }
    setEwPass('');
    setPortalStatus((prev) => ({
      edumarshal: prev?.edumarshal ?? { configured: false, username: null },
      examweb: { configured: true, username: ewUser.trim() },
      geminiConfigured: prev?.geminiConfigured ?? false,
    }));
    onNotify?.('ExamWeb credentials encrypted & saved.', 'success');
  };

  const handleSubmitCaptcha = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!captchaInput.trim()) return;
    setCaptchaSubmitting(true);
    setCaptchaError(null);
    const overrideCreds = !portalStatus?.examweb.configured || showEwCredOverride;
    const res = await submitExamWebCaptcha({
      captcha: captchaInput.trim(),
      username: overrideCreds && ewUser.trim() ? ewUser.trim() : undefined,
      password: overrideCreds && ewPass ? ewPass : undefined,
    });
    setCaptchaSubmitting(false);
    if (!res.ok || !res.result) {
      if (res.message) {
        setCaptchaError(res.message);
      } else if (res.error === 'INVALID_CAPTCHA') {
        setCaptchaError('Incorrect CAPTCHA — refresh and try again.');
      } else if (res.error === 'SESSION_EXPIRED') {
        setCaptchaError('CAPTCHA session expired — click reload.');
      } else if (res.error === 'EXAMWEB_NOT_CONFIGURED') {
        setCaptchaError('Save your ExamWeb enrollment number and password first.');
      } else {
        setCaptchaError('ExamWeb login failed. Check credentials and CAPTCHA.');
      }
      return;
    }
    if (overrideCreds && ewUser.trim()) {
      setPortalStatus((prev) => ({
        edumarshal: prev?.edumarshal ?? { configured: false, username: null },
        examweb: { configured: true, username: ewUser.trim() },
        geminiConfigured: prev?.geminiConfigured ?? false,
      }));
      setEwPass('');
    }
    setResults(res.result);
    const latest = res.result.semesters[res.result.semesters.length - 1];
    if (latest) setExpandedSem(latest.semester);
    setCaptchaOpen(false);
    setRoute({ kind: 'results' });
    onNotify?.('Results updated and cached offline.', 'success');
  };

  const activeSemester =
    route.kind === 'semester' || route.kind === 'subject'
      ? config.semesters.find((s) => s.id === route.semesterId) ?? null
      : null;

  return (
    <div className="max-w-[1120px] mx-auto px-4 md:px-8 py-6 space-y-6 pb-20">
      {/* Contextual RAG Search Bar */}
      <div className="space-y-2.5">
        <form onSubmit={(e) => void runSearch(e)} className="flex items-center gap-2">
          <div
            className="flex-1 min-w-0 h-11 px-3.5 rounded-[10px] flex items-center gap-2.5 transition-colors"
            style={{
              backgroundColor: 'var(--t-surface)',
              border: '1px solid var(--t-line-strong)',
            }}
          >
            <Search size={15} strokeWidth={1.5} style={{ color: 'var(--t-ink-3)' }} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (!e.target.value.trim()) setSearchResults(null);
              }}
              placeholder="Search inside PDFs, notes, syllabus, PYQs, or course codes…"
              className="flex-1 min-w-0 bg-transparent text-[13.5px] outline-none"
              style={{ color: 'var(--t-ink-1)' }}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSearchResults(null);
                }}
                className="p-1 rounded hover:opacity-80 cursor-pointer"
                style={{ color: 'var(--t-ink-3)' }}
                aria-label="Clear search"
              >
                <X size={13} strokeWidth={1.5} />
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={searching}
            aria-label="Search files"
            className="h-11 px-4 rounded-[10px] text-xs font-medium flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
          >
            {searching ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} strokeWidth={1.6} />}
            <span className="hidden sm:inline">Search</span>
          </button>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] px-1" style={{ color: 'var(--t-ink-3)' }}>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-num">
            <span className="whitespace-nowrap">{indexStats ? `${indexStats.totalIndexed} indexed` : 'Search ready'}</span>
            {indexStats && !indexStats.geminiConfigured && (
              <span>· Filename search active (smart PDF OCR needs a Gemini API key)</span>
            )}
          </div>
          {driveConnected === false && (
            <button
              type="button"
              onClick={startDriveConnect}
              className="flex items-center gap-1.5 underline underline-offset-2 cursor-pointer"
              style={{ color: 'var(--t-accent)' }}
            >
              <HardDrive size={11} strokeWidth={1.5} />
              <span>Connect Google Drive</span>
            </button>
          )}
        </div>
      </div>

      {/* RAG Search Results Overlay Section */}
      <AnimatePresence>
        {searchResults !== null && (
          <motion.section
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={VIEW_TRANSITION}
            className="rounded-[12px] p-4 space-y-3"
            style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line-strong)' }}
          >
            <div className="flex items-center justify-between">
              <div className="text-xs font-medium">
                {searchResults.length === 0
                  ? 'No indexed matches found'
                  : `${searchResults.length} contextual match${searchResults.length === 1 ? '' : 'es'}`}
              </div>
              <button
                type="button"
                onClick={() => setSearchResults(null)}
                className="text-xs cursor-pointer"
                style={{ color: 'var(--t-ink-3)' }}
              >
                Close
              </button>
            </div>
            {searchResults.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--t-ink-3)' }}>
                Open a subject folder and click &ldquo;Index folder&rdquo; (or upload files through Triage) so their content is searchable.
              </p>
            ) : (
              <div className="divide-y" style={{ borderColor: 'var(--t-line)' }}>
                {searchResults.map((hit) => {
                  const Icon = getFileIcon(hit.name, hit.mimeType);
                  return (
                    <button
                      key={hit.fileId}
                      type="button"
                      onClick={() =>
                        setActiveFile({
                          id: hit.fileId,
                          name: hit.name,
                          mimeType: hit.mimeType,
                          sizeBytes: hit.sizeBytes,
                          folderPath: hit.folderPath,
                        })
                      }
                      className="w-full py-3 px-2 -mx-2 rounded-[8px] text-left row-hover flex items-start gap-3 cursor-pointer"
                    >
                      <Icon size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" style={{ color: 'var(--t-accent)' }} />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13.5px] font-medium truncate">{hit.name}</span>
                          {hit.courseCode && (
                            <span
                              className="text-[10px] font-mono-num px-1.5 py-0.5 rounded"
                              style={{ backgroundColor: 'var(--t-active)', color: 'var(--t-accent)' }}
                            >
                              {hit.courseCode}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono-num truncate" style={{ color: 'var(--t-ink-3)' }}>
                          {hit.folderPath}
                        </div>
                        {(hit.snippet || hit.summary) && <HighlightedSnippet text={hit.snippet || hit.summary} />}
                        {hit.topics.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {hit.topics.slice(0, 5).map((t) => (
                              <span
                                key={t}
                                className="text-[10px] px-1.5 py-0.5 rounded-full"
                                style={{ backgroundColor: 'var(--t-bg)', color: 'var(--t-ink-3)', border: '1px solid var(--t-line)' }}
                              >
                                {t}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </motion.section>
        )}
      </AnimatePresence>

      {/* Breadcrumb Bar (zero dropdowns!) */}
      {route.kind !== 'root' && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs" style={{ color: 'var(--t-ink-3)' }}>
          <button
            type="button"
            onClick={() => {
              if (route.kind === 'folder') {
                if (route.parent.kind === 'root') setRoute({ kind: 'root' });
                else setRoute({ kind: 'subject', semesterId: route.parent.semesterId, subject: route.parent.subject });
              } else if (route.kind === 'subject') {
                setRoute({ kind: 'semester', semesterId: route.semesterId });
              } else {
                setRoute({ kind: 'root' });
              }
            }}
            className="h-7 px-2 rounded-[6px] flex items-center gap-1 row-hover cursor-pointer"
            style={{ color: 'var(--t-ink-2)' }}
          >
            <ArrowLeft size={13} strokeWidth={1.5} />
            <span>Back</span>
          </button>
          <button type="button" onClick={() => setRoute({ kind: 'root' })} className="hover:underline cursor-pointer">
            Academics
          </button>
          {activeSemester && (
            <>
              <ChevronRight size={12} />
              <button
                type="button"
                onClick={() => setRoute({ kind: 'semester', semesterId: activeSemester.id })}
                className="hover:underline cursor-pointer"
                style={{ color: route.kind === 'semester' ? 'var(--t-ink-1)' : undefined }}
              >
                {activeSemester.label}
              </button>
            </>
          )}
          {route.kind === 'subject' && (
            <>
              <ChevronRight size={12} />
              <span className="font-medium" style={{ color: 'var(--t-ink-1)' }}>
                {route.subject}
              </span>
            </>
          )}
          {route.kind === 'folder' && (
            <>
              {route.parent.kind === 'subject' && (
                <>
                  <ChevronRight size={12} />
                  <button
                    type="button"
                    onClick={() => {
                      const p = route.parent;
                      if (p.kind === 'subject') {
                        setRoute({ kind: 'semester', semesterId: p.semesterId });
                      }
                    }}
                    className="hover:underline cursor-pointer"
                  >
                    {config.semesters.find((s) => s.id === (route.parent.kind === 'subject' ? route.parent.semesterId : ''))?.label}
                  </button>
                  <ChevronRight size={12} />
                  <button
                    type="button"
                    onClick={() => {
                      if (route.parent.kind === 'subject') setRoute(route.parent);
                    }}
                    className="hover:underline cursor-pointer"
                  >
                    {route.parent.subject}
                  </button>
                </>
              )}
              <ChevronRight size={12} />
              <span className="font-medium" style={{ color: 'var(--t-ink-1)' }}>
                {route.title}
              </span>
            </>
          )}
          {(route.kind === 'attendance' || route.kind === 'results') && (
            <>
              <ChevronRight size={12} />
              <span className="font-medium capitalize" style={{ color: 'var(--t-ink-1)' }}>
                {route.kind}
              </span>
            </>
          )}
        </div>
      )}

      {/* Main Content Area */}
      <AnimatePresence mode="wait">
        {route.kind === 'root' && (
          <motion.div
            key="root"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={VIEW_TRANSITION}
            className="space-y-8"
          >
            {/* Semesters Tile Grid */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-[13px] font-medium" style={{ color: 'var(--t-ink-2)' }}>
                  Semesters
                </h2>
                <button
                  type="button"
                  onClick={openResultsCaptchaModal}
                  className="h-7 px-3 rounded-[7px] flex items-center gap-1.5 text-xs font-medium cursor-pointer"
                  style={{
                    backgroundColor: 'rgba(200,169,110,0.12)',
                    border: '1px solid rgba(200,169,110,0.35)',
                    color: 'var(--t-accent)',
                  }}
                >
                  <Trophy size={12} strokeWidth={1.6} />
                  <span>Results</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {config.semesters.map((sem) => {
                  const isActive = sem.subtitle?.toLowerCase().includes('active');
                  if (editingSemId === sem.id) {
                    return (
                      <div
                        key={sem.id}
                        className="p-4 rounded-[12px] flex flex-col justify-between gap-2.5"
                        style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-accent)' }}
                      >
                        <input
                          autoFocus
                          value={editSemLabel}
                          onChange={(e) => setEditSemLabel(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleRenameSemester(sem);
                            if (e.key === 'Escape') setEditingSemId(null);
                          }}
                          placeholder="Semester name"
                          className="h-8 px-2.5 rounded-[6px] text-xs bg-transparent outline-none"
                          style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-ink-1)' }}
                        />
                        <input
                          value={editSemSubtitle}
                          onChange={(e) => setEditSemSubtitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleRenameSemester(sem);
                            if (e.key === 'Escape') setEditingSemId(null);
                          }}
                          placeholder="Subtitle (e.g. Active · CSE)"
                          className="h-8 px-2.5 rounded-[6px] text-xs bg-transparent outline-none"
                          style={{ border: '1px solid var(--t-line)', color: 'var(--t-ink-2)' }}
                        />
                        <div className="flex gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => void handleRenameSemester(sem)}
                            className="flex-1 h-7 rounded-[6px] text-xs font-medium cursor-pointer"
                            style={{ backgroundColor: 'var(--t-accent)', color: '#11100e' }}
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingSemId(null)}
                            className="h-7 px-2.5 rounded-[6px] text-xs cursor-pointer"
                            style={{ color: 'var(--t-ink-3)' }}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div
                      key={sem.id}
                      className="group relative text-left p-5 rounded-[12px] flex flex-col justify-between gap-6 row-hover transition-colors"
                      style={{
                        backgroundColor: 'var(--t-surface)',
                        border: isActive ? '1px solid rgba(200,169,110,0.42)' : '1px solid var(--t-line)',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => setRoute({ kind: 'semester', semesterId: sem.id })}
                        className="absolute inset-0 rounded-[12px] cursor-pointer"
                        aria-label={`Open ${sem.label}`}
                      />
                      <div className="relative z-10 flex items-start justify-between pointer-events-none">
                        <div
                          className="w-9 h-9 rounded-[8px] flex items-center justify-center"
                          style={{
                            backgroundColor: isActive ? 'rgba(200,169,110,0.14)' : 'var(--t-bg)',
                            color: isActive ? 'var(--t-accent)' : 'var(--t-ink-2)',
                          }}
                        >
                          <GraduationCap size={17} strokeWidth={1.5} />
                        </div>
                        <div className="flex items-center gap-1 pointer-events-auto">
                          {confirmDeleteSemId === sem.id ? (
                            <button
                              type="button"
                              onClick={() => void handleDeleteSemester(sem)}
                              className="h-6 px-2 rounded-[5px] text-[10px] font-medium cursor-pointer"
                              style={{ backgroundColor: 'var(--t-danger)', color: 'var(--t-danger-fg)' }}
                            >
                              Delete
                            </button>
                          ) : (
                            <div className="flex items-center gap-0.5 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditSemLabel(sem.label);
                                  setEditSemSubtitle(sem.subtitle ?? '');
                                  setEditingSemId(sem.id);
                                }}
                                className="h-6 w-6 rounded-[5px] flex items-center justify-center row-hover cursor-pointer"
                                style={{ color: 'var(--t-ink-3)' }}
                                aria-label={`Rename ${sem.label}`}
                                title="Rename semester"
                              >
                                <Pencil size={11} strokeWidth={1.5} />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteSemId(sem.id)}
                                className="h-6 w-6 rounded-[5px] flex items-center justify-center row-hover cursor-pointer"
                                style={{ color: 'var(--t-ink-3)' }}
                                aria-label={`Delete ${sem.label}`}
                                title="Remove semester"
                              >
                                <Trash2 size={11} strokeWidth={1.5} />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="relative z-10 space-y-1 pointer-events-none">
                        <div className="text-[15px] font-semibold tracking-[-0.015em]">{sem.label}</div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs" style={{ color: isActive ? 'var(--t-accent)' : 'var(--t-ink-3)' }}>
                            {sem.subtitle || 'Coursework'}
                          </span>
                          <span className="text-[11px] font-mono-num shrink-0" style={{ color: 'var(--t-ink-3)' }}>
                            {sem.subjects.length} subj
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {addingSemester ? (
                  <div
                    className="p-4 rounded-[12px] flex flex-col justify-between gap-3"
                    style={{ backgroundColor: 'var(--t-surface)', border: '1px dashed var(--t-line-strong)' }}
                  >
                    <input
                      autoFocus
                      value={newSemLabel}
                      onChange={(e) => setNewSemLabel(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleAddSemester();
                        if (e.key === 'Escape') setAddingSemester(false);
                      }}
                      placeholder="e.g. Semester 4"
                      className="h-9 px-3 rounded-[7px] text-xs bg-transparent outline-none"
                      style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-ink-1)' }}
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleAddSemester()}
                        className="flex-1 h-8 rounded-[7px] text-xs font-medium cursor-pointer"
                        style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                      >
                        Add
                      </button>
                      <button
                        type="button"
                        onClick={() => setAddingSemester(false)}
                        className="h-8 px-3 rounded-[7px] text-xs cursor-pointer"
                        style={{ color: 'var(--t-ink-3)' }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddingSemester(true)}
                    className="p-5 rounded-[12px] flex flex-col items-center justify-center gap-2 min-h-[140px] row-hover cursor-pointer"
                    style={{
                      backgroundColor: 'transparent',
                      border: '1px dashed var(--t-line-strong)',
                      color: 'var(--t-ink-3)',
                    }}
                  >
                    <Plus size={18} strokeWidth={1.5} />
                    <span className="text-xs font-medium">Add semester</span>
                  </button>
                )}
              </div>
            </section>

            {/* Campus & Records Row */}
            <section className="space-y-3">
              <h2 className="text-[13px] font-medium" style={{ color: 'var(--t-ink-2)' }}>
                Campus &amp; Records
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <button
                  type="button"
                  onClick={() => setRoute({ kind: 'attendance' })}
                  className="text-left p-4 rounded-[12px] flex items-center gap-3.5 row-hover cursor-pointer"
                  style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
                >
                  <div className="w-9 h-9 rounded-[8px] flex items-center justify-center shrink-0" style={{ backgroundColor: 'var(--t-bg)', color: 'var(--t-ink-2)' }}>
                    <CalendarCheck size={16} strokeWidth={1.5} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-medium">Attendance</div>
                    <div className="text-[11px] font-mono-num" style={{ color: attendance ? (attendance.overall.percentage >= 75 ? 'var(--t-ok)' : 'var(--t-warn)') : 'var(--t-ink-3)' }}>
                      {attendance ? `${attendance.overall.percentage}%` : 'EduMarshal'}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setRoute({ kind: 'results' })}
                  className="text-left p-4 rounded-[12px] flex items-center gap-3.5 row-hover cursor-pointer"
                  style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
                >
                  <div className="w-9 h-9 rounded-[8px] flex items-center justify-center shrink-0" style={{ backgroundColor: 'var(--t-bg)', color: 'var(--t-accent)' }}>
                    <Trophy size={16} strokeWidth={1.5} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-medium">Exam Results</div>
                    <div className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                      {results?.overall.cgpa != null ? `CGPA ${results.overall.cgpa}` : 'GGSIPU Portal'}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setRoute({
                      kind: 'folder',
                      path: `${config.rootFolder}/Certificates`,
                      title: 'Certificates',
                      parent: { kind: 'root' },
                    })
                  }
                  className="text-left p-4 rounded-[12px] flex items-center gap-3.5 row-hover cursor-pointer"
                  style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
                >
                  <div className="w-9 h-9 rounded-[8px] flex items-center justify-center shrink-0" style={{ backgroundColor: 'var(--t-bg)', color: 'var(--t-ink-2)' }}>
                    <Award size={16} strokeWidth={1.5} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-medium">Certificates</div>
                    <div className="text-[11px] truncate" style={{ color: 'var(--t-ink-3)' }}>
                      Vault on Drive
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setRoute({
                      kind: 'folder',
                      path: `${config.rootFolder}/Past Results`,
                      title: 'Past Results',
                      parent: { kind: 'root' },
                    })
                  }
                  className="text-left p-4 rounded-[12px] flex items-center gap-3.5 row-hover cursor-pointer"
                  style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
                >
                  <div className="w-9 h-9 rounded-[8px] flex items-center justify-center shrink-0" style={{ backgroundColor: 'var(--t-bg)', color: 'var(--t-ink-2)' }}>
                    <ScrollText size={16} strokeWidth={1.5} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-medium">Past Results</div>
                    <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>
                      Marks archive
                    </div>
                  </div>
                </button>
              </div>
            </section>
          </motion.div>
        )}

        {route.kind === 'semester' && activeSemester && (
          <motion.div
            key={`sem-${activeSemester.id}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={VIEW_TRANSITION}
            className="space-y-4"
          >
            <div>
              <h2 className="text-[20px] font-semibold tracking-[-0.02em]">{activeSemester.label}</h2>
              <p className="text-xs mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
                Pick a subject to open its ordered Drive folders.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {activeSemester.subjects.map((subj) => {
                if (editingSubject === subj) {
                  return (
                    <div
                      key={subj}
                      className="p-4 rounded-[12px] flex flex-col justify-between gap-2.5"
                      style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-accent)' }}
                    >
                      <input
                        autoFocus
                        value={editSubjectName}
                        onChange={(e) => setEditSubjectName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleRenameSubject(activeSemester, subj);
                          if (e.key === 'Escape') setEditingSubject(null);
                        }}
                        className="h-8 px-2.5 rounded-[6px] text-xs bg-transparent outline-none"
                        style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-ink-1)' }}
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => void handleRenameSubject(activeSemester, subj)}
                          className="flex-1 h-7 rounded-[6px] text-xs font-medium cursor-pointer"
                          style={{ backgroundColor: 'var(--t-accent)', color: '#11100e' }}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingSubject(null)}
                          className="h-7 px-2.5 rounded-[6px] text-xs cursor-pointer"
                          style={{ color: 'var(--t-ink-3)' }}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  );
                }
                return (
                  <div
                    key={subj}
                    className="group relative p-5 rounded-[12px] flex items-center gap-3 row-hover transition-colors"
                    style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
                  >
                    <button
                      type="button"
                      onClick={() => setRoute({ kind: 'subject', semesterId: activeSemester.id, subject: subj })}
                      className="absolute inset-0 rounded-[12px] cursor-pointer"
                      aria-label={`Open ${subj}`}
                    />
                    <div className="relative z-10 w-9 h-9 rounded-[8px] flex items-center justify-center shrink-0 pointer-events-none" style={{ backgroundColor: 'var(--t-bg)', color: 'var(--t-accent)' }}>
                      <Folder size={17} strokeWidth={1.5} />
                    </div>
                    <div className="relative z-10 min-w-0 flex-1 pointer-events-none">
                      <div className="text-[14px] font-medium truncate">{subj}</div>
                      <div className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                        {config.resourceCategories.length} folders
                      </div>
                    </div>
                    <div className="relative z-10 flex items-center gap-0.5 shrink-0">
                      {confirmDeleteSubject === subj ? (
                        <button
                          type="button"
                          onClick={() => void handleDeleteSubject(activeSemester, subj)}
                          className="h-6 px-2 rounded-[5px] text-[10px] font-medium cursor-pointer"
                          style={{ backgroundColor: 'var(--t-danger)', color: 'var(--t-danger-fg)' }}
                        >
                          Trash
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditSubjectName(subj);
                              setEditingSubject(subj);
                            }}
                            className="h-7 w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                            style={{ color: 'var(--t-ink-3)' }}
                            aria-label={`Rename ${subj}`}
                            title="Rename subject"
                          >
                            <Pencil size={12} strokeWidth={1.5} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteSubject(subj)}
                            className="h-7 w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                            style={{ color: 'var(--t-ink-3)' }}
                            aria-label={`Delete ${subj}`}
                            title="Trash subject folder"
                          >
                            <Trash2 size={12} strokeWidth={1.5} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}

              {addingSubject ? (
                <div
                  className="p-4 rounded-[12px] flex flex-col justify-between gap-2.5"
                  style={{ backgroundColor: 'var(--t-surface)', border: '1px dashed var(--t-line-strong)' }}
                >
                  <input
                    autoFocus
                    value={newSubjectName}
                    onChange={(e) => setNewSubjectName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleAddSubject(activeSemester);
                      if (e.key === 'Escape') setAddingSubject(false);
                    }}
                    placeholder="Subject name"
                    className="h-9 px-3 rounded-[7px] text-xs bg-transparent outline-none"
                    style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-ink-1)' }}
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void handleAddSubject(activeSemester)}
                      className="flex-1 h-7 rounded-[6px] text-xs font-medium cursor-pointer"
                      style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddingSubject(false)}
                      className="h-7 px-3 rounded-[6px] text-xs cursor-pointer"
                      style={{ color: 'var(--t-ink-3)' }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingSubject(true)}
                  className="p-5 rounded-[12px] flex items-center justify-center gap-2 row-hover cursor-pointer"
                  style={{ border: '1px dashed var(--t-line-strong)', color: 'var(--t-ink-3)' }}
                >
                  <Plus size={16} strokeWidth={1.5} />
                  <span className="text-xs font-medium">Add subject</span>
                </button>
              )}
            </div>
          </motion.div>
        )}

        {route.kind === 'subject' && activeSemester && (
          <motion.div
            key={`subj-${route.subject}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={VIEW_TRANSITION}
            className="space-y-4"
          >
            <div>
              <h2 className="text-[20px] font-semibold tracking-[-0.02em]">{route.subject}</h2>
              <p className="text-xs font-mono-num mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
                {config.rootFolder}/{activeSemester.label.replace('Semester ', 'Sem ')}/{route.subject}
              </p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {config.resourceCategories.map((cat) => {
                const Icon = getCategoryIcon(cat);
                const fullPath = `${config.rootFolder}/${activeSemester.label.replace('Semester ', 'Sem ')}/${route.subject}/${cat}`;
                if (editingCategory === cat) {
                  return (
                    <div
                      key={cat}
                      className="p-4 rounded-[12px] flex flex-col justify-between gap-2.5"
                      style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-accent)' }}
                    >
                      <input
                        autoFocus
                        value={editCategoryName}
                        onChange={(e) => setEditCategoryName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleRenameCategory(activeSemester, route.subject, cat);
                          if (e.key === 'Escape') setEditingCategory(null);
                        }}
                        className="h-8 px-2.5 rounded-[6px] text-xs bg-transparent outline-none"
                        style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-ink-1)' }}
                      />
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleRenameCategory(activeSemester, route.subject, cat)}
                          className="flex-1 h-7 rounded-[6px] text-xs font-medium cursor-pointer"
                          style={{ backgroundColor: 'var(--t-accent)', color: '#11100e' }}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingCategory(null)}
                          className="h-7 px-2 rounded-[6px] text-xs cursor-pointer"
                          style={{ color: 'var(--t-ink-3)' }}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  );
                }
                return (
                  <div
                    key={cat}
                    className="group relative text-left p-5 rounded-[12px] flex flex-col gap-4 row-hover transition-colors"
                    style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setRoute({
                          kind: 'folder',
                          path: fullPath,
                          title: cat,
                          parent: { kind: 'subject', semesterId: activeSemester.id, subject: route.subject },
                        })
                      }
                      className="absolute inset-0 rounded-[12px] cursor-pointer"
                      aria-label={`Open ${cat}`}
                    />
                    <div className="relative z-10 flex items-start justify-between pointer-events-none">
                      <Icon size={18} strokeWidth={1.5} style={{ color: 'var(--t-accent)' }} />
                      <div className="flex items-center gap-0.5 pointer-events-auto">
                        {confirmDeleteCategory === cat ? (
                          <button
                            type="button"
                            onClick={() => void handleDeleteCategory(activeSemester, route.subject, cat)}
                            className="h-6 px-2 rounded-[5px] text-[10px] font-medium cursor-pointer"
                            style={{ backgroundColor: 'var(--t-danger)', color: 'var(--t-danger-fg)' }}
                          >
                            Trash
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditCategoryName(cat);
                                setEditingCategory(cat);
                              }}
                              className="h-6 w-6 rounded-[5px] flex items-center justify-center row-hover cursor-pointer sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                              style={{ color: 'var(--t-ink-3)' }}
                              aria-label={`Rename ${cat}`}
                            >
                              <Pencil size={11} strokeWidth={1.5} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteCategory(cat)}
                              className="h-6 w-6 rounded-[5px] flex items-center justify-center row-hover cursor-pointer sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                              style={{ color: 'var(--t-ink-3)' }}
                              aria-label={`Delete ${cat}`}
                            >
                              <Trash2 size={11} strokeWidth={1.5} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="relative z-10 text-[14px] font-medium pointer-events-none">{cat}</div>
                  </div>
                );
              })}

              {addingCategory ? (
                <div
                  className="p-4 rounded-[12px] flex flex-col justify-between gap-2"
                  style={{ backgroundColor: 'var(--t-surface)', border: '1px dashed var(--t-line-strong)' }}
                >
                  <input
                    autoFocus
                    value={newCategoryName}
                    onChange={(e) => setNewCategoryName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleAddCategory();
                      if (e.key === 'Escape') setAddingCategory(false);
                    }}
                    placeholder="Folder name"
                    className="h-8 px-2.5 rounded-[6px] text-xs bg-transparent outline-none"
                    style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-ink-1)' }}
                  />
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleAddCategory()}
                      className="flex-1 h-7 rounded-[6px] text-xs font-medium cursor-pointer"
                      style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                    >
                      Add
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddingCategory(false)}
                      className="h-7 px-2 rounded-[6px] text-xs cursor-pointer"
                      style={{ color: 'var(--t-ink-3)' }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingCategory(true)}
                  className="p-5 rounded-[12px] flex flex-col items-center justify-center gap-2 row-hover cursor-pointer"
                  style={{ border: '1px dashed var(--t-line-strong)', color: 'var(--t-ink-3)' }}
                >
                  <Plus size={16} strokeWidth={1.5} />
                  <span className="text-xs font-medium">Add folder</span>
                </button>
              )}
            </div>
          </motion.div>
        )}

        {route.kind === 'folder' && (
          <motion.div
            key={`folder-${route.path}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={VIEW_TRANSITION}
            onDragOver={(e) => {
              e.preventDefault();
              setDraggingOver(true);
            }}
            onDragLeave={() => setDraggingOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDraggingOver(false);
              void handleUploadFiles(e.dataTransfer.files);
            }}
            className="space-y-4 rounded-[14px] p-1 transition-colors"
            style={{
              outline: draggingOver ? '1.5px dashed var(--t-accent)' : 'none',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-[20px] font-semibold tracking-[-0.02em]">{route.title}</h2>
                <div className="text-[11px] font-mono-num truncate" style={{ color: 'var(--t-ink-3)' }}>
                  {route.path}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {folderFiles.length > 0 && (
                  <button
                    type="button"
                    disabled={indexingFolder}
                    onClick={() => void handleIndexCurrentFolder()}
                    className="h-8 px-3 rounded-[7px] flex items-center gap-1.5 text-xs row-hover cursor-pointer disabled:opacity-50"
                    style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)', color: 'var(--t-ink-2)' }}
                  >
                    {indexingFolder ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} strokeWidth={1.5} />}
                    <span className="hidden sm:inline">Index folder</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={uploading || !folderId}
                  onClick={() => uploadInputRef.current?.click()}
                  className="h-8 px-3.5 rounded-[7px] flex items-center gap-1.5 text-xs font-medium cursor-pointer disabled:opacity-50"
                  style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                >
                  {uploading ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} strokeWidth={1.6} />}
                  <span>{uploading ? 'Uploading…' : 'Upload'}</span>
                </button>
                <input
                  ref={uploadInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    void handleUploadFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
              </div>
            </div>

            {folderLoading ? (
              <div className="py-12 flex items-center justify-center gap-2 text-xs" style={{ color: 'var(--t-ink-3)' }}>
                <Loader2 size={15} className="animate-spin" />
                <span>Syncing Google Drive folder…</span>
              </div>
            ) : folderError ? (
              <div
                className="p-8 rounded-[12px] flex flex-col items-center justify-center text-center gap-3"
                style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
              >
                <HardDrive size={20} strokeWidth={1.5} style={{ color: 'var(--t-ink-3)' }} />
                <div className="text-sm font-medium">{folderError}</div>
                {driveConnected === false ? (
                  <button
                    type="button"
                    onClick={startDriveConnect}
                    className="h-8 px-4 rounded-[7px] text-xs font-medium cursor-pointer"
                    style={{ backgroundColor: 'var(--t-accent)', color: '#11100e' }}
                  >
                    Connect Google Drive
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void loadFolder(route.path)}
                    className="h-8 px-3.5 rounded-[7px] text-xs row-hover cursor-pointer"
                    style={{ border: '1px solid var(--t-line-strong)' }}
                  >
                    Retry
                  </button>
                )}
              </div>
            ) : folderFiles.length === 0 ? (
              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                className="w-full py-14 rounded-[12px] flex flex-col items-center justify-center gap-2.5 cursor-pointer row-hover"
                style={{ border: '1px dashed var(--t-line-strong)', color: 'var(--t-ink-3)' }}
              >
                <Upload size={20} strokeWidth={1.5} />
                <div className="text-[13px] font-medium" style={{ color: 'var(--t-ink-2)' }}>
                  Drop files here or click to upload
                </div>
                <div className="text-xs">Supports PDF, DOCX, XLSX, PPTX, MD, code, images, ZIP, video, and audio (≤25 MB).</div>
              </button>
            ) : (
              <div
                className="rounded-[12px] overflow-hidden divide-y"
                style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
              >
                {folderFiles.map((f) => {
                  const Icon = getFileIcon(f.name, f.mimeType);
                  return (
                    <div
                      key={f.id}
                      className="px-4 py-3 flex items-center justify-between gap-3 row-hover transition-colors"
                    >
                      {editingFileId === f.id ? (
                        <div className="flex-1 flex items-center gap-2 min-w-0">
                          <input
                            autoFocus
                            value={editFileName}
                            onChange={(e) => setEditFileName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handleRenameFile(f.id);
                              if (e.key === 'Escape') setEditingFileId(null);
                            }}
                            className="flex-1 min-w-0 h-8 px-2.5 rounded-[6px] text-xs bg-transparent outline-none"
                            style={{ border: '1px solid var(--t-accent)', color: 'var(--t-ink-1)' }}
                          />
                          <button
                            type="button"
                            onClick={() => void handleRenameFile(f.id)}
                            className="h-7 px-2.5 rounded-[6px] text-[11px] font-medium cursor-pointer shrink-0"
                            style={{ backgroundColor: 'var(--t-accent)', color: '#11100e' }}
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingFileId(null)}
                            className="h-7 px-2 rounded-[6px] text-[11px] cursor-pointer shrink-0"
                            style={{ color: 'var(--t-ink-3)' }}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setActiveFile({
                                id: f.id,
                                name: f.name,
                                mimeType: f.mimeType,
                                sizeBytes: Number(f.size ?? 0),
                                folderPath: route.path,
                                modifiedTime: f.modifiedTime,
                                webViewLink: f.webViewLink,
                              })
                            }
                            className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
                          >
                            <Icon size={16} strokeWidth={1.5} className="shrink-0" style={{ color: 'var(--t-accent)' }} />
                            <div className="min-w-0">
                              <div className="text-[13.5px] font-medium truncate">{f.name}</div>
                              <div className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                                {formatBytes(f.size)}
                                {f.modifiedTime ? ` · ${formatRelativeTime(f.modifiedTime)}` : ''}
                              </div>
                            </div>
                          </button>

                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setEditFileName(f.name);
                                setEditingFileId(f.id);
                              }}
                              className="h-7 w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer"
                              style={{ color: 'var(--t-ink-3)' }}
                              aria-label="Rename file"
                              title="Rename file"
                            >
                              <Pencil size={12} strokeWidth={1.5} />
                            </button>
                            {trashConfirmId === f.id ? (
                              <button
                                type="button"
                                onClick={() => void handleTrashFile(f.id)}
                                className="h-7 px-2.5 rounded-[6px] text-[11px] font-medium cursor-pointer"
                                style={{ backgroundColor: 'var(--t-danger)', color: 'var(--t-danger-fg)' }}
                              >
                                Trash
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setTrashConfirmId(f.id)}
                                className="h-7 w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer"
                                style={{ color: 'var(--t-ink-3)' }}
                                aria-label="Move to Trash"
                              >
                                <Trash2 size={13} strokeWidth={1.5} />
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </motion.div>
        )}

        {route.kind === 'attendance' && (
          <motion.div
            key="attendance"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={VIEW_TRANSITION}
            className="space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[20px] font-semibold tracking-[-0.02em]">Attendance &amp; Bunk Budget</h2>
                <p className="text-xs" style={{ color: 'var(--t-ink-3)' }}>
                  Live from EduMarshal against the 75% threshold.
                </p>
              </div>
              {portalStatus?.edumarshal.configured && (
                <button
                  type="button"
                  disabled={attLoading}
                  onClick={() => void handleRefreshAttendance()}
                  className="h-8 px-3 rounded-[7px] flex items-center gap-1.5 text-xs font-medium cursor-pointer disabled:opacity-50"
                  style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                >
                  <RefreshCw size={12} className={attLoading ? 'animate-spin' : ''} />
                  <span>Refresh</span>
                </button>
              )}
            </div>

            {attError && (
              <div
                className="px-4 py-2.5 rounded-[8px] text-xs"
                style={{ backgroundColor: 'rgba(235,87,87,0.1)', color: 'var(--t-danger)', border: '1px solid rgba(235,87,87,0.3)' }}
              >
                {attError}
              </div>
            )}

            {attendance && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-4 rounded-[10px]" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
                    <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>Overall</div>
                    <div className="text-[22px] font-semibold font-mono-num mt-1" style={{ color: attendance.overall.percentage >= 75 ? 'var(--t-ok)' : 'var(--t-warn)' }}>
                      {attendance.overall.percentage}%
                    </div>
                  </div>
                  <div className="p-4 rounded-[10px]" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
                    <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>Attended</div>
                    <div className="text-[22px] font-semibold font-mono-num mt-1">
                      {attendance.overall.present}/{attendance.overall.total}
                    </div>
                  </div>
                  <div className="p-4 rounded-[10px]" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
                    <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>Safe to skip</div>
                    <div className="text-[22px] font-semibold font-mono-num mt-1" style={{ color: 'var(--t-ok)' }}>
                      {attendance.overall.canSkip}
                    </div>
                  </div>
                  <div className="p-4 rounded-[10px]" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
                    <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>Must attend</div>
                    <div className="text-[22px] font-semibold font-mono-num mt-1" style={{ color: attendance.overall.mustAttend > 0 ? 'var(--t-danger)' : 'var(--t-ink-3)' }}>
                      {attendance.overall.mustAttend}
                    </div>
                  </div>
                </div>

                <div className="rounded-[12px] overflow-x-auto subtle-scroll" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
                  <table className="w-full text-left text-xs min-w-[540px]">
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--t-line)', color: 'var(--t-ink-3)' }}>
                        <th className="py-2.5 px-4 font-medium">Subject</th>
                        <th className="py-2.5 px-3 font-medium text-right">Classes</th>
                        <th className="py-2.5 px-3 font-medium text-right">%</th>
                        <th className="py-2.5 px-4 font-medium text-right">75% Budget</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y" style={{ borderColor: 'var(--t-line)' }}>
                      {attendance.subjects.map((sub) => (
                        <tr key={sub.id}>
                          <td className="py-3 px-4">
                            <div className="font-medium text-[13px]">{sub.name}</div>
                            {sub.code && <div className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>{sub.code}</div>}
                          </td>
                          <td className="py-3 px-3 text-right font-mono-num">{sub.present}/{sub.total}</td>
                          <td className="py-3 px-3 text-right font-mono-num font-medium" style={{ color: sub.status === 'safe' ? 'var(--t-ok)' : sub.status === 'warning' ? 'var(--t-warn)' : 'var(--t-danger)' }}>
                            {sub.percentage}%
                          </td>
                          <td className="py-3 px-4 text-right font-mono-num" style={{ color: sub.mustAttend > 0 ? 'var(--t-danger)' : 'var(--t-ink-2)' }}>
                            {sub.mustAttend > 0 ? `Attend next ${sub.mustAttend}` : `Can skip ${sub.canSkip}`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Encrypted EduMarshal Credential Form */}
            <form
              onSubmit={(e) => void handleSaveEduMarshal(e)}
              className="p-5 rounded-[12px] space-y-3"
              style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
            >
              <div className="flex items-center gap-2 text-xs font-medium">
                <KeyRound size={13} strokeWidth={1.5} style={{ color: 'var(--t-accent)' }} />
                <span>
                  {portalStatus?.edumarshal.configured
                    ? `Update EduMarshal login (saved for ${portalStatus.edumarshal.username})`
                    : 'Connect EduMarshal (encrypted & stored securely)'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  value={emUser}
                  onChange={(e) => setEmUser(e.target.value)}
                  placeholder="Roll number / username"
                  autoComplete="username"
                  className="h-9 px-3 rounded-[7px] text-xs bg-transparent outline-none"
                  style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-ink-1)' }}
                />
                <input
                  type="password"
                  value={emPass}
                  onChange={(e) => setEmPass(e.target.value)}
                  placeholder="EduMarshal password"
                  autoComplete="current-password"
                  className="h-9 px-3 rounded-[7px] text-xs bg-transparent outline-none"
                  style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-ink-1)' }}
                />
                <button
                  type="submit"
                  disabled={emSaving || !emUser.trim() || !emPass}
                  className="h-9 px-4 rounded-[7px] text-xs font-medium cursor-pointer disabled:opacity-50"
                  style={{ backgroundColor: 'var(--t-accent)', color: '#11100e' }}
                >
                  {emSaving ? 'Saving…' : 'Save & sync'}
                </button>
              </div>
            </form>
          </motion.div>
        )}

        {route.kind === 'results' && (
          <motion.div
            key="results"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={VIEW_TRANSITION}
            className="space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[20px] font-semibold tracking-[-0.02em]">GGSIPU Results</h2>
                <p className="text-xs" style={{ color: 'var(--t-ink-3)' }}>
                  {results
                    ? `${results.student.name} · ${results.student.rollNumber}`
                    : 'Your encrypted ExamWeb credentials stay on the server; you only enter the CAPTCHA.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void openResultsCaptchaModal()}
                className="h-8 px-3.5 rounded-[7px] flex items-center gap-1.5 text-xs font-medium cursor-pointer"
                style={{ backgroundColor: 'var(--t-accent)', color: '#11100e' }}
              >
                <RefreshCw size={12} strokeWidth={1.6} />
                <span>Fetch latest results</span>
              </button>
            </div>

            {results && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div className="p-4 rounded-[10px]" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
                    <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>CGPA</div>
                    <div className="text-[24px] font-semibold font-mono-num mt-1" style={{ color: 'var(--t-accent)' }}>
                      {results.overall.cgpa ?? '—'}
                    </div>
                  </div>
                  <div className="p-4 rounded-[10px]" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
                    <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>Credits</div>
                    <div className="text-[24px] font-semibold font-mono-num mt-1">{results.overall.totalCredits}</div>
                  </div>
                  <div className="p-4 rounded-[10px] col-span-2 sm:col-span-1" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
                    <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>Semesters</div>
                    <div className="text-[24px] font-semibold font-mono-num mt-1">{results.semesters.length}</div>
                  </div>
                </div>

                <div className="space-y-3">
                  {results.semesters.map((sem) => {
                    const open = expandedSem === sem.semester;
                    return (
                      <div
                        key={sem.semester}
                        className="rounded-[12px] overflow-hidden"
                        style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedSem(open ? null : sem.semester)}
                          className="w-full px-5 py-3.5 flex items-center justify-between row-hover cursor-pointer"
                        >
                          <span className="text-[14px] font-semibold">Semester {sem.semester}</span>
                          <span className="text-xs font-mono-num flex items-center gap-3" style={{ color: 'var(--t-ink-2)' }}>
                            <span>{sem.credits} cr</span>
                            <span style={{ color: 'var(--t-accent)' }}>SGPA {sem.sgpa ?? '—'}</span>
                            <ChevronRight size={14} className={open ? 'rotate-90 transition-transform' : 'transition-transform'} />
                          </span>
                        </button>
                        {open && (
                          <div className="overflow-x-auto subtle-scroll" style={{ borderTop: '1px solid var(--t-line)' }}>
                            <table className="w-full text-left text-xs min-w-[540px]">
                              <thead>
                                <tr style={{ color: 'var(--t-ink-3)', borderBottom: '1px solid var(--t-line)' }}>
                                  <th className="py-2 px-4 font-medium">Paper</th>
                                  <th className="py-2 px-2 font-medium text-right">Int</th>
                                  <th className="py-2 px-2 font-medium text-right">Ext</th>
                                  <th className="py-2 px-2 font-medium text-right">Total</th>
                                  <th className="py-2 px-4 font-medium text-right">Grade</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y" style={{ borderColor: 'var(--t-line)' }}>
                                {sem.subjects.map((sub) => (
                                  <tr key={sub.paperCode}>
                                    <td className="py-2.5 px-4">
                                      <div className="font-medium">{sub.paperTitle}</div>
                                      <div className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                                        {sub.paperCode} {sub.credits ? `· ${sub.credits} cr` : ''}
                                      </div>
                                    </td>
                                    <td className="py-2.5 px-2 text-right font-mono-num">{sub.internal}</td>
                                    <td className="py-2.5 px-2 text-right font-mono-num">{sub.external}</td>
                                    <td className="py-2.5 px-2 text-right font-mono-num font-medium">{sub.total ?? '—'}</td>
                                    <td className="py-2.5 px-4 text-right font-mono-num font-semibold" style={{ color: sub.passed === false ? 'var(--t-danger)' : 'var(--t-accent)' }}>
                                      {sub.grade ?? '—'}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <form
              onSubmit={(e) => void handleSaveExamWebCreds(e)}
              className="p-5 rounded-[12px] space-y-3"
              style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
            >
              <div className="flex items-center gap-2 text-xs font-medium">
                <KeyRound size={13} strokeWidth={1.5} style={{ color: 'var(--t-accent)' }} />
                <span>
                  {portalStatus?.examweb.configured
                    ? `Update ExamWeb login (saved for ${portalStatus.examweb.username})`
                    : 'Save GGSIPU ExamWeb credentials (encrypted)'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  value={ewUser}
                  onChange={(e) => setEwUser(e.target.value)}
                  placeholder="Enrollment number"
                  autoComplete="username"
                  className="h-9 px-3 rounded-[7px] text-xs bg-transparent outline-none"
                  style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-ink-1)' }}
                />
                <input
                  type="password"
                  value={ewPass}
                  onChange={(e) => setEwPass(e.target.value)}
                  placeholder="ExamWeb password"
                  autoComplete="current-password"
                  className="h-9 px-3 rounded-[7px] text-xs bg-transparent outline-none"
                  style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-ink-1)' }}
                />
                <button
                  type="submit"
                  disabled={ewSaving || !ewUser.trim() || !ewPass}
                  className="h-9 px-4 rounded-[7px] text-xs font-medium cursor-pointer disabled:opacity-50"
                  style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                >
                  {ewSaving ? 'Saving…' : 'Save credentials'}
                </button>
              </div>
            </form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Human-Solved ExamWeb CAPTCHA Modal */}
      <AnimatePresence>
        {captchaOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="fixed inset-0 z-[1650] flex items-center justify-center p-4"
            style={{ backgroundColor: 'var(--t-overlay)' }}
            onClick={() => setCaptchaOpen(false)}
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.97, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 6 }}
              transition={{ duration: 0.16, ease: TRIAGE_EASE }}
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => void handleSubmitCaptcha(e)}
              className="w-full max-w-[380px] rounded-[14px] p-5 space-y-4"
              style={{
                backgroundColor: 'var(--t-elevated)',
                border: '1px solid var(--t-line-strong)',
                boxShadow: 'var(--t-shadow-modal)',
              }}
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-[15px] font-semibold">GGSIPU Results</h3>
                  <p className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>
                    Type the ExamWeb CAPTCHA below to fetch your latest marksheet.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCaptchaOpen(false)}
                  className="p-1 rounded row-hover cursor-pointer"
                  style={{ color: 'var(--t-ink-3)' }}
                  aria-label="Close"
                >
                  <X size={15} strokeWidth={1.5} />
                </button>
              </div>

              {!portalStatus?.examweb.configured || showEwCredOverride ? (
                <div className="space-y-2">
                  <input
                    value={ewUser}
                    onChange={(e) => setEwUser(e.target.value)}
                    placeholder={portalStatus?.examweb.username || 'Enrollment number'}
                    autoComplete="username"
                    className="w-full h-9 px-3 rounded-[7px] text-xs bg-transparent outline-none"
                    style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-ink-1)' }}
                  />
                  <input
                    type="password"
                    value={ewPass}
                    onChange={(e) => setEwPass(e.target.value)}
                    placeholder="ExamWeb password"
                    autoComplete="current-password"
                    className="w-full h-9 px-3 rounded-[7px] text-xs bg-transparent outline-none"
                    style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-ink-1)' }}
                  />
                </div>
              ) : (
                <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--t-ink-3)' }}>
                  <span className="font-mono-num">Using saved login: {portalStatus.examweb.username}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setEwUser(portalStatus.examweb.username ?? '');
                      setShowEwCredOverride(true);
                    }}
                    className="underline underline-offset-2 cursor-pointer"
                    style={{ color: 'var(--t-accent)' }}
                  >
                    Change login
                  </button>
                </div>
              )}

              <div
                className="h-20 rounded-[8px] flex items-center justify-center relative overflow-hidden"
                style={{ backgroundColor: '#f5f5f5', border: '1px solid var(--t-line)' }}
              >
                {captchaLoading ? (
                  <Loader2 size={18} className="animate-spin text-neutral-600" />
                ) : captchaImg ? (
                  <img src={captchaImg} alt="GGSIPU ExamWeb CAPTCHA" className="h-full object-contain" />
                ) : (
                  <span className="text-xs text-neutral-500">CAPTCHA unavailable</span>
                )}
                <button
                  type="button"
                  onClick={() => void openResultsCaptchaModal()}
                  className="absolute right-2 top-2 h-7 w-7 rounded-[6px] flex items-center justify-center bg-black/70 text-white cursor-pointer"
                  title="Reload CAPTCHA"
                  aria-label="Reload CAPTCHA"
                >
                  <RefreshCw size={12} strokeWidth={1.6} />
                </button>
              </div>

              <input
                autoFocus
                value={captchaInput}
                onChange={(e) => setCaptchaInput(e.target.value)}
                placeholder="Enter CAPTCHA characters"
                className="w-full h-10 px-3 rounded-[7px] text-sm font-mono-num tracking-wider bg-transparent outline-none"
                style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-ink-1)' }}
              />

              {captchaError && (
                <div className="text-xs" style={{ color: 'var(--t-danger)' }}>
                  {captchaError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCaptchaOpen(false)}
                  className="h-8 px-3 rounded-[7px] text-xs cursor-pointer"
                  style={{ color: 'var(--t-ink-3)' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={captchaSubmitting || !captchaInput.trim()}
                  className="h-8 px-4 rounded-[7px] text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  style={{ backgroundColor: 'var(--t-accent)', color: '#11100e' }}
                >
                  {captchaSubmitting && <Loader2 size={12} className="animate-spin" />}
                  <span>Fetch results</span>
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Lazy-Loaded Universal File Viewer */}
      {activeFile && (
        <Suspense fallback={null}>
          <UniversalFileViewer
            file={activeFile}
            onClose={() => setActiveFile(null)}
            onNotify={onNotify}
            onFileUpdated={() => {
              if (route.kind === 'folder') void loadFolder(route.path);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

export default AcademicsView;
