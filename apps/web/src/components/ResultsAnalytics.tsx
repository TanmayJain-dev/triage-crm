import { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronRight,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { ExamResultsData, InternalMarkRow, InternalMarksData } from '../lib/academics.ts';
import { saveInternalMarks } from '../lib/academics.ts';
import { VIEW_TRANSITION } from '../lib/motion.ts';
import { Select } from './Select.tsx';

interface ResultsAnalyticsProps {
  results: ExamResultsData | null;
  internalMarks: InternalMarksData | null;
  onInternalMarksSaved: (data: InternalMarksData) => void;
  onOpenCaptchaFetch: () => void;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error' | 'warn') => void;
}

const GRADE_ORDER = ['O', 'A+', 'A', 'B+', 'B', 'C', 'P', 'F'] as const;

const GRADE_BAND_LABELS: Record<(typeof GRADE_ORDER)[number], string> = {
  O: '90–100',
  'A+': '75–89',
  A: '65–74',
  'B+': '55–64',
  B: '50–54',
  C: '45–49',
  P: '40–44',
  F: 'Below 40',
};

const TARGET_GRADE_OPTIONS = [
  { value: 'O', label: 'O (90+)', hint: '10 GP' },
  { value: 'A+', label: 'A+ (75+)', hint: '9 GP' },
  { value: 'A', label: 'A (65+)', hint: '8 GP' },
  { value: 'B+', label: 'B+ (55+)', hint: '7 GP' },
  { value: 'B', label: 'B (50+)', hint: '6 GP' },
  { value: 'C', label: 'C (45+)', hint: '5 GP' },
  { value: 'P', label: 'P (40+)', hint: '4 GP' },
];

const GRADE_THRESHOLDS = [
  { grade: 'O', min: 90, gp: 10 },
  { grade: 'A+', min: 75, gp: 9 },
  { grade: 'A', min: 65, gp: 8 },
  { grade: 'B+', min: 55, gp: 7 },
  { grade: 'B', min: 50, gp: 6 },
  { grade: 'C', min: 45, gp: 5 },
  { grade: 'P', min: 40, gp: 4 },
] as const;

const SEM3_PRESET: InternalMarkRow[] = [
  { paperCode: 'ES-201', paperTitle: 'Computational Methods', credits: 4, semester: 3, internal: 34, maxInternal: 40, maxTotal: 100, source: 'manual' },
  { paperCode: 'CIC-205', paperTitle: 'Discrete Mathematics', credits: 4, semester: 3, internal: 34, maxInternal: 40, maxTotal: 100, source: 'manual' },
  { paperCode: 'ECC-207', paperTitle: 'Digital Logic and Computer Design', credits: 4, semester: 3, internal: 34, maxInternal: 40, maxTotal: 100, source: 'manual' },
  { paperCode: 'CIC-209', paperTitle: 'Data Structures', credits: 4, semester: 3, internal: 36, maxInternal: 40, maxTotal: 100, source: 'manual' },
  { paperCode: 'CIC-211', paperTitle: 'Object Oriented Programming using C++', credits: 4, semester: 3, internal: 36, maxInternal: 40, maxTotal: 100, source: 'manual' },
  { paperCode: 'HS-203', paperTitle: 'Indian Knowledge System', credits: 2, semester: 3, internal: 36, maxInternal: 40, maxTotal: 100, source: 'manual' },
  { paperCode: 'ES-251', paperTitle: 'Computational Methods Lab', credits: 1, semester: 3, internal: 38, maxInternal: 40, maxTotal: 100, source: 'manual' },
  { paperCode: 'ECC-253', paperTitle: 'DLCD Lab', credits: 1, semester: 3, internal: 38, maxInternal: 40, maxTotal: 100, source: 'manual' },
  { paperCode: 'CIC-255', paperTitle: 'Data Structures Lab', credits: 1, semester: 3, internal: 39, maxInternal: 40, maxTotal: 100, source: 'manual' },
  { paperCode: 'CIC-257', paperTitle: 'OOP using C++ Lab', credits: 1, semester: 3, internal: 39, maxInternal: 40, maxTotal: 100, source: 'manual' },
];

type PaperSplitKind = 'split' | 'external-only' | 'internal-only' | 'custom' | 'missing';

interface NormalizedSubject {
  semester: number;
  paperCode: string;
  paperTitle: string;
  credits: number | null;
  internal: number | null;
  external: number | null;
  internalRaw: string;
  externalRaw: string;
  total: number | null;
  grade: string | null;
  gp: number | null;
  passed: boolean | null;
  splitKind: PaperSplitKind;
}

interface ChartPoint {
  semester: number;
  isProjected: boolean;
  credits: number;
  totalMarks: number | null;
  maxMarks: number | null;
  percentage: number | null;
  sgpa: number | null;
  cumulativeCgpa: number | null;
  intSum?: number;
  intMax?: number;
  targetBreakdown?: string;
}

const ACCENT_WASH = 'color-mix(in srgb, var(--t-accent) 13%, transparent)';
const ACCENT_BORDER = 'color-mix(in srgb, var(--t-accent) 42%, transparent)';
const ACCENT_BAR_SOFT = 'color-mix(in srgb, var(--t-accent) 26%, transparent)';
const STONE_BAR = 'color-mix(in srgb, var(--t-ink-2) 62%, transparent)';
const DANGER_LINE = 'color-mix(in srgb, var(--t-danger) 55%, transparent)';
const ACCENT_LINE = 'color-mix(in srgb, var(--t-accent) 70%, transparent)';

function parseNum(raw: string | number | null | undefined): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw ?? '').trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  return null;
}

function getGradeMeta(grade: string) {
  return GRADE_THRESHOLDS.find((t) => t.grade === grade) ?? GRADE_THRESHOLDS[0]!;
}

function gradeToneColor(grade: string | null, passed?: boolean | null): string {
  if (passed === false || grade === 'F') return 'var(--t-danger)';
  if (grade === 'O') return 'var(--t-accent)';
  if (grade === 'A+') return 'var(--t-ink-1)';
  return 'var(--t-ink-2)';
}

function classifyPaperSplit(
  internal: number | null,
  external: number | null,
  total: number | null
): PaperSplitKind {
  if (internal === null && external === null) return total !== null ? 'custom' : 'missing';
  // NUES / 100-mark external-only papers (e.g., HS-115 reporting internal=0 or blank, external=88)
  if ((internal === null || internal === 0) && external !== null && external > 60) {
    return 'external-only';
  }
  if (internal === null && external !== null) return 'external-only';
  // Continuous evaluation / internal-only papers
  if ((external === null || external === 0) && internal !== null && internal > 40) {
    return 'internal-only';
  }
  if (external === null && internal !== null) return 'internal-only';
  if (internal !== null && external !== null && internal <= 40 && external <= 60) {
    return 'split';
  }
  return 'custom';
}

function computeDynamicDomain(points: ChartPoint[]): {
  yMin: number;
  yMax: number;
  ticks: number[];
} {
  const vals: number[] = [];
  for (const p of points) {
    if (p.sgpa !== null) vals.push(p.sgpa);
    if (p.cumulativeCgpa !== null) vals.push(p.cumulativeCgpa);
  }
  if (vals.length === 0) {
    return { yMin: 0, yMax: 10, ticks: [0, 2.5, 5, 7.5, 10] };
  }
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  let yMin = Math.max(0, Math.floor((rawMin - 0.35) * 2) / 2);
  let yMax = Math.min(10, Math.ceil((rawMax + 0.25) * 2) / 2);

  if (rawMax >= 9.2) yMax = 10;

  if (yMax - yMin < 1.5) {
    const deficit = 1.5 - (yMax - yMin);
    const addTop = Math.min(10 - yMax, Math.ceil((deficit / 2) * 2) / 2);
    yMax = Math.min(10, yMax + addTop);
    const rem = 1.5 - (yMax - yMin);
    yMin = Math.max(0, Math.floor((yMin - rem) * 2) / 2);
  }

  const span = yMax - yMin;
  const step = span <= 2.5 ? 0.5 : span <= 5.5 ? 1 : 2;
  const alignedMin = Math.max(0, Math.floor(yMin / step) * step);
  const alignedMax = Math.min(10, Math.ceil(yMax / step) * step);
  const ticks: number[] = [];
  for (let t = alignedMin; t <= alignedMax + 0.001; t += step) {
    ticks.push(Math.round(t * 10) / 10);
  }
  return { yMin: alignedMin, yMax: Math.max(alignedMin + step, alignedMax), ticks };
}

function gradeFillColor(grade: (typeof GRADE_ORDER)[number]): string {
  if (grade === 'F') return 'var(--t-danger)';
  if (grade === 'O') return 'var(--t-accent)';
  if (grade === 'A+') return 'color-mix(in srgb, var(--t-accent) 62%, var(--t-ink-2))';
  if (grade === 'A') return 'var(--t-ink-2)';
  return 'var(--t-ink-3)';
}

function formatSplitSummary(sub: NormalizedSubject): string {
  if (sub.splitKind === 'external-only') {
    return `100-pt eval (ext ${sub.external ?? sub.total ?? '—'})`;
  }
  if (sub.splitKind === 'internal-only') {
    return `Continuous eval (int ${sub.internal ?? sub.total ?? '—'})`;
  }
  if (sub.splitKind === 'split') {
    return `Int ${sub.internal}/40 · Ext ${sub.external}/60`;
  }
  if (sub.splitKind === 'custom') {
    const iStr = sub.internal !== null ? `Int ${sub.internal}` : null;
    const eStr = sub.external !== null ? `Ext ${sub.external}` : null;
    return [iStr, eStr].filter(Boolean).join(' · ') || 'Custom scale';
  }
  return 'Marks unavailable';
}

function formatSplitPcts(sub: NormalizedSubject): string | null {
  if (sub.splitKind !== 'split' || sub.internal === null || sub.external === null) return null;
  const intPct = Math.round((sub.internal / 40) * 100);
  const extPct = Math.round((sub.external / 60) * 100);
  return `${intPct}% int · ${extPct}% ext`;
}

export function ResultsAnalytics({
  results,
  internalMarks,
  onInternalMarksSaved,
  onOpenCaptchaFetch,
  onNotify,
}: ResultsAnalyticsProps) {
  const prefersReducedMotion = useReducedMotion();
  const marksheetsSectionRef = useRef<HTMLElement | null>(null);

  // Pending (internals-only) semester rows merged right into Marksheets
  const [draftRows, setDraftRows] = useState<InternalMarkRow[]>(internalMarks?.rows ?? []);
  const [draftSem, setDraftSem] = useState<number>(internalMarks?.semester ?? 3);
  const [editingInternals, setEditingInternals] = useState(false);
  const [savingInternals, setSavingInternals] = useState(false);
  const [targetGrades, setTargetGrades] = useState<Record<string, string>>({});

  // Analytics interactive view controls
  const [showProjected, setShowProjected] = useState(true);
  const [selectedChartSem, setSelectedChartSem] = useState<number | null>(null);
  const [breakdownSem, setBreakdownSem] = useState<number | 'all' | null>(null);

  // Responsive container width measurement for sharp SVG typography at 390px / 820px / 1440px
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const [chartWidth, setChartWidth] = useState(680);

  useEffect(() => {
    const el = chartContainerRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.max(260, Math.floor(el.clientWidth));
      if (next > 0) setChartWidth(next);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [results]);

  useEffect(() => {
    if (internalMarks?.rows) {
      setDraftRows(internalMarks.rows);
      setDraftSem(internalMarks.semester);
    }
  }, [internalMarks]);

  const declaredSemNums = useMemo(
    () => new Set((results?.semesters ?? []).map((s) => s.semester)),
    [results]
  );

  // Show internals-only semester inside Marksheets whenever that semester's external result isn't declared yet
  const showPendingSemester = draftRows.length > 0 && !declaredSemNums.has(draftSem);
  const defaultOpenSem = showPendingSemester
    ? draftSem
    : results?.semesters[results.semesters.length - 1]?.semester ?? null;
  const [expandedSem, setExpandedSem] = useState<number | null>(defaultOpenSem);
  const autoExpandedRef = useRef<boolean>(defaultOpenSem !== null);

  // Auto-expand runs strictly ONCE so closing a semester keeps it closed
  useEffect(() => {
    if (!autoExpandedRef.current && defaultOpenSem !== null) {
      autoExpandedRef.current = true;
      setExpandedSem(defaultOpenSem);
    }
  }, [defaultOpenSem]);

  // Compute full statistical aggregates from declared marksheets
  const stats = useMemo(() => {
    if (!results) return null;
    let totalMarks = 0;
    let maxMarks = 0;
    let totalCredits = 0;
    let totalPoints = 0;
    let earnedCredits = 0;
    let backlogCount = 0;
    const gradeDist: Record<string, number> = {
      O: 0,
      'A+': 0,
      A: 0,
      'B+': 0,
      B: 0,
      C: 0,
      P: 0,
      F: 0,
    };
    const gradeCredits: Record<string, number> = {
      O: 0,
      'A+': 0,
      A: 0,
      'B+': 0,
      B: 0,
      C: 0,
      P: 0,
      F: 0,
    };

    let intSum = 0;
    let intMax = 0;
    let extSum = 0;
    let extMax = 0;
    let nonSplitCount = 0;
    let splitPaperCount = 0;

    const allSubjects: NormalizedSubject[] = [];

    const semSeries: ChartPoint[] = results.semesters.map((sem) => {
      let sMarks = 0;
      let sMax = 0;
      let sCredits = 0;
      let sPoints = 0;
      for (const sub of sem.subjects) {
        const tot = parseNum(sub.total);
        const iv = parseNum(sub.internal);
        const ev = parseNum(sub.external);
        const splitKind = classifyPaperSplit(iv, ev, tot);
        if (tot !== null) {
          sMarks += tot;
          sMax += 100;
        }
        if (splitKind === 'split' && iv !== null && ev !== null) {
          intSum += iv;
          intMax += 40;
          extSum += ev;
          extMax += 60;
          splitPaperCount += 1;
        } else if (tot !== null) {
          nonSplitCount += 1;
        }
        if (sub.grade && sub.grade in gradeDist) {
          gradeDist[sub.grade] = (gradeDist[sub.grade] ?? 0) + 1;
          if (sub.credits !== null) {
            gradeCredits[sub.grade] = (gradeCredits[sub.grade] ?? 0) + sub.credits;
          }
        }
        if (sub.passed === false || sub.grade === 'F') backlogCount += 1;
        if (sub.credits !== null && sub.gradePoint !== null) {
          sCredits += sub.credits;
          sPoints += sub.credits * sub.gradePoint;
          if (sub.passed !== false) earnedCredits += sub.credits;
        }
        allSubjects.push({
          semester: sem.semester,
          paperCode: sub.paperCode,
          paperTitle: sub.paperTitle,
          credits: sub.credits,
          internal: iv,
          external: ev,
          internalRaw: sub.internal,
          externalRaw: sub.external,
          total: tot,
          grade: sub.grade,
          gp: sub.gradePoint,
          passed: sub.passed,
          splitKind,
        });
      }
      totalMarks += sMarks;
      maxMarks += sMax;
      totalCredits += sCredits;
      totalPoints += sPoints;
      const sgpa =
        sem.sgpa ?? (sCredits > 0 ? Math.round((sPoints / sCredits) * 100) / 100 : null);
      const cumCgpa =
        totalCredits > 0 ? Math.round((totalPoints / totalCredits) * 100) / 100 : null;
      return {
        semester: sem.semester,
        isProjected: false,
        credits: sem.credits || sCredits,
        totalMarks: sem.totalMarks ?? sMarks,
        maxMarks: sem.maxMarks ?? sMax,
        percentage: sMax > 0 ? Math.round((sMarks / sMax) * 1000) / 10 : null,
        sgpa,
        cumulativeCgpa: sem.cumulativeCgpa ?? cumCgpa,
      };
    });

    const cgpa =
      results.overall.cgpa ??
      (totalCredits > 0 ? Math.round((totalPoints / totalCredits) * 100) / 100 : null);
    const percentage = maxMarks > 0 ? Math.round((totalMarks / maxMarks) * 1000) / 10 : null;
    const division =
      results.overall.division ??
      (cgpa === null
        ? null
        : cgpa >= 7.5
          ? 'First Division with Distinction'
          : cgpa >= 6.5
            ? 'First Division'
            : 'Second Division');

    const latestSem = semSeries[semSeries.length - 1] ?? null;
    const prevSem = semSeries.length >= 2 ? semSeries[semSeries.length - 2] ?? null : null;
    const deltaSgpa =
      latestSem?.sgpa != null && prevSem?.sgpa != null
        ? Math.round((latestSem.sgpa - prevSem.sgpa) * 100) / 100
        : null;

    const scoredSubs = allSubjects.filter((s) => s.total !== null);
    const strongest = scoredSubs.slice().sort((a, b) => (b.total ?? 0) - (a.total ?? 0))[0] ?? null;
    const weakest =
      scoredSubs.length > 1
        ? scoredSubs.slice().sort((a, b) => (a.total ?? 0) - (b.total ?? 0))[0] ?? null
        : null;

    const nearMisses = scoredSubs
      .map((s) => {
        const nextTier = GRADE_THRESHOLDS.slice()
          .reverse()
          .find((t) => t.min > (s.total ?? 0));
        if (!nextTier) return null;
        return {
          ...s,
          nextGrade: nextTier.grade,
          gap: Math.ceil(nextTier.min - (s.total ?? 0)),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => a.gap - b.gap || (b.credits ?? 0) - (a.credits ?? 0))
      .slice(0, 4);

    const finalGradeDist = results.overall.gradeDistribution ?? gradeDist;
    const totalGradedPapers = GRADE_ORDER.reduce((acc, g) => acc + (finalGradeDist[g] ?? 0), 0);
    const topTierCount = (finalGradeDist['O'] ?? 0) + (finalGradeDist['A+'] ?? 0);
    const topTierCredits = (gradeCredits['O'] ?? 0) + (gradeCredits['A+'] ?? 0);
    const totalDistCredits = GRADE_ORDER.reduce((acc, g) => acc + (gradeCredits[g] ?? 0), 0);

    return {
      totalMarks: results.overall.totalMarks ?? totalMarks,
      maxMarks: results.overall.maxMarks ?? maxMarks,
      percentage: results.overall.percentage ?? percentage,
      totalCredits,
      totalPoints,
      earnedCredits: results.overall.earnedCredits ?? earnedCredits,
      backlogCount: results.overall.backlogCount ?? backlogCount,
      cgpa,
      division,
      gradeDist: finalGradeDist,
      gradeCredits,
      totalGradedPapers,
      topTierCount,
      topTierCredits,
      totalDistCredits,
      semSeries,
      allSubjects,
      intAvgPct: intMax > 0 ? Math.round((intSum / intMax) * 1000) / 10 : null,
      extAvgPct: extMax > 0 ? Math.round((extSum / extMax) * 1000) / 10 : null,
      splitPaperCount,
      nonSplitCount,
      deltaSgpa,
      prevSemNum: prevSem?.semester ?? null,
      latestSemNum: latestSem?.semester ?? null,
      strongest,
      weakest,
      nearMisses,
    };
  }, [results]);

  // Projected totals for the internals-only semester driven live by Target Grade dropdowns in Marksheets
  const pendingSummary = useMemo(() => {
    if (!showPendingSemester) return null;
    let credits = 0;
    let targetPoints = 0;
    let intSum = 0;
    let intMax = 0;
    const gradeCounts: Record<string, number> = {};
    const leveragePapers: Array<InternalMarkRow & { targetGrade: string; neededExt: number; maxExt: number }> = [];

    for (const r of draftRows) {
      const selectedGrade = targetGrades[r.paperCode] ?? 'O';
      const meta = getGradeMeta(selectedGrade);
      const maxExt = Math.max(1, r.maxTotal - r.maxInternal);
      const neededExt = Math.ceil(meta.min - r.internal);
      credits += r.credits;
      targetPoints += r.credits * meta.gp;
      intSum += r.internal;
      intMax += r.maxInternal;
      gradeCounts[selectedGrade] = (gradeCounts[selectedGrade] ?? 0) + 1;
      leveragePapers.push({ ...r, targetGrade: selectedGrade, neededExt, maxExt });
    }

    const targetSgpa = credits > 0 ? Math.round((targetPoints / credits) * 100) / 100 : null;
    const pastCredits = stats?.totalCredits ?? 0;
    const pastPoints = stats?.totalPoints ?? 0;
    const projectedCgpa =
      pastCredits + credits > 0
        ? Math.round(((pastPoints + targetPoints) / (pastCredits + credits)) * 100) / 100
        : targetSgpa;

    const targetBreakdown = GRADE_ORDER.filter((g) => (gradeCounts[g] ?? 0) > 0)
      .map((g) => `${gradeCounts[g]}× ${g}`)
      .join(' · ');

    const minCredits = leveragePapers.length > 0 ? Math.min(...leveragePapers.map((p) => p.credits)) : 1;
    const topLeverage = leveragePapers
      .slice()
      .sort((a, b) => b.credits - a.credits || b.neededExt - a.neededExt)
      .slice(0, 3);

    return {
      credits,
      intSum,
      intMax,
      targetSgpa,
      projectedCgpa,
      targetBreakdown,
      topLeverage,
      minCredits: Math.max(1, minCredits),
    };
  }, [showPendingSemester, draftRows, targetGrades, stats]);

  // Unified maxExt label check for pending semester table header
  const uniformMaxExt = useMemo(() => {
    if (draftRows.length === 0) return 60;
    const first = Math.max(1, draftRows[0]!.maxTotal - draftRows[0]!.maxInternal);
    return draftRows.every((r) => Math.max(1, r.maxTotal - r.maxInternal) === first) ? first : null;
  }, [draftRows]);

  const handleSaveInternals = async () => {
    setSavingInternals(true);
    const res = await saveInternalMarks(draftSem, draftRows);
    setSavingInternals(false);
    if (!res.ok || !res.internalMarks) {
      onNotify?.('Could not save internal marks.', 'error');
      return;
    }
    onInternalMarksSaved(res.internalMarks);
    setEditingInternals(false);
    onNotify?.('Internal marks saved.', 'success');
  };

  // Chart series combining declared semesters + optional live projected pending semester
  const chartPoints = useMemo<ChartPoint[]>(() => {
    if (!stats) return [];
    const pts = stats.semSeries.slice();
    if (showPendingSemester && showProjected && pendingSummary?.targetSgpa != null) {
      pts.push({
        semester: draftSem,
        isProjected: true,
        credits: pendingSummary.credits,
        totalMarks: null,
        maxMarks: null,
        percentage: null,
        sgpa: pendingSummary.targetSgpa,
        cumulativeCgpa: pendingSummary.projectedCgpa,
        intSum: pendingSummary.intSum,
        intMax: pendingSummary.intMax,
        targetBreakdown: pendingSummary.targetBreakdown,
      });
    }
    return pts;
  }, [stats, showPendingSemester, showProjected, pendingSummary, draftSem]);

  const chartDomain = useMemo(() => computeDynamicDomain(chartPoints), [chartPoints]);

  const activeChartPoint = useMemo(() => {
    if (chartPoints.length === 0) return null;
    if (selectedChartSem !== null) {
      const matched = chartPoints.find((p) => p.semester === selectedChartSem);
      if (matched) return matched;
    }
    const lastDeclared = [...chartPoints].reverse().find((p) => !p.isProjected);
    return lastDeclared ?? chartPoints[chartPoints.length - 1] ?? null;
  }, [chartPoints, selectedChartSem]);

  // Breakdown filter resolution
  const activeBreakdownFilter = useMemo<number | 'all'>(() => {
    if (!stats) return 'all';
    if (breakdownSem === 'all') return 'all';
    if (breakdownSem !== null && stats.semSeries.some((s) => s.semester === breakdownSem)) {
      return breakdownSem;
    }
    return stats.semSeries[stats.semSeries.length - 1]?.semester ?? 'all';
  }, [stats, breakdownSem]);

  const breakdownGroups = useMemo(() => {
    if (!stats) return [];
    if (activeBreakdownFilter === 'all') {
      return stats.semSeries.map((sem) => ({
        semester: sem.semester,
        subjects: stats.allSubjects.filter((s) => s.semester === sem.semester),
      }));
    }
    return [
      {
        semester: activeBreakdownFilter,
        subjects: stats.allSubjects.filter((s) => s.semester === activeBreakdownFilter),
      },
    ];
  }, [stats, activeBreakdownFilter]);

  // Chart pixel geometry driven by live measured width so text never shrinks on 390px
  const chartH = 224;
  const padL = chartWidth < 420 ? 34 : 42;
  const padR = chartWidth < 420 ? 14 : 24;
  const padT = 28;
  const padB = 38;
  const innerW = Math.max(180, chartWidth - padL - padR);
  const innerH = chartH - padT - padB;
  const ySpan = Math.max(0.5, chartDomain.yMax - chartDomain.yMin);
  const toY = (val: number) =>
    padT + innerH - ((Math.max(chartDomain.yMin, Math.min(chartDomain.yMax, val)) - chartDomain.yMin) / ySpan) * innerH;

  const chartLayout = useMemo(() => {
    const n = Math.max(1, chartPoints.length);
    const maxGroupSpan = Math.min(innerW, Math.max(Math.min(innerW, 240), n * 168));
    const groupStart = padL + (innerW - maxGroupSpan) / 2;
    const slotW = maxGroupSpan / n;
    const barW = Math.min(56, Math.max(28, slotW * 0.44));
    return chartPoints.map((pt, i) => ({
      point: pt,
      slotLeft: groupStart + slotW * i,
      slotW,
      cx: groupStart + slotW * i + slotW / 2,
      barW,
      sgpaY: pt.sgpa !== null ? toY(pt.sgpa) : padT + innerH,
      cgpaY: pt.cumulativeCgpa !== null ? toY(pt.cumulativeCgpa) : padT + innerH,
    }));
  }, [chartPoints, innerW, padL, padT, innerH, chartDomain.yMin, ySpan]);

  const declaredNodes = chartLayout.filter((n) => !n.point.isProjected && n.point.cumulativeCgpa !== null);
  const projectedNode = chartLayout.find((n) => n.point.isProjected && n.point.cumulativeCgpa !== null) ?? null;
  const lastDeclaredNode = declaredNodes[declaredNodes.length - 1] ?? null;

  const marksheetMeta = stats
    ? `${stats.semSeries.length} declared${showPendingSemester ? ` · Sem ${draftSem} pending` : ''}`
    : showPendingSemester
      ? `Sem ${draftSem} pending`
      : null;

  return (
    <div className="space-y-10">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[20px] font-semibold tracking-[-0.02em] m-0">Results</h2>
          <p className="text-xs mt-1 m-0 leading-relaxed" style={{ color: 'var(--t-ink-3)' }}>
            {results
              ? `${results.student.name} · ${results.student.rollNumber}${results.student.batch ? ` · Batch ${results.student.batch}` : ''}`
              : 'Fetch your marksheets and current internal marks from GGSIPU ExamWeb.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!showPendingSemester && !declaredSemNums.has(3) && (
            <button
              type="button"
              onClick={() => {
                setDraftSem(3);
                setDraftRows(SEM3_PRESET);
                setEditingInternals(true);
                autoExpandedRef.current = true;
                setExpandedSem(3);
              }}
              className="h-9 sm:h-8 px-3 rounded-[8px] text-xs font-medium row-hover cursor-pointer transition-colors ease-triage"
              style={{
                border: '1px solid var(--t-line-strong)',
                color: 'var(--t-ink-2)',
              }}
            >
              Add Sem 3 internals
            </button>
          )}
          <button
            type="button"
            onClick={onOpenCaptchaFetch}
            className="h-9 sm:h-8 px-3.5 rounded-[8px] flex items-center gap-1.5 text-xs font-medium cursor-pointer shrink-0 transition-opacity ease-triage hover:opacity-90"
            style={{
              backgroundColor: 'var(--t-primary-bg)',
              color: 'var(--t-primary-fg)',
            }}
          >
            <RefreshCw size={13} strokeWidth={1.5} />
            <span>{results ? 'Refresh from ExamWeb' : 'Fetch from ExamWeb'}</span>
          </button>
        </div>
      </div>

      {/* SECTION 1: MARKSHEETS */}
      <section ref={marksheetsSectionRef} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[13px] font-medium m-0" style={{ color: 'var(--t-ink-2)' }}>
            Marksheets
          </h3>
          {marksheetMeta && (
            <span className="text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
              {marksheetMeta}
            </span>
          )}
        </div>

        {!results && !showPendingSemester ? (
          <div
            className="p-8 rounded-[12px] flex flex-col items-center justify-center text-center gap-3"
            style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
          >
            <Sparkles size={20} strokeWidth={1.5} style={{ color: 'var(--t-accent)' }} />
            <div className="text-sm font-medium">No marksheets fetched yet</div>
            <button
              type="button"
              onClick={onOpenCaptchaFetch}
              className="h-9 px-4 rounded-[8px] text-xs font-medium cursor-pointer"
              style={{
                backgroundColor: 'var(--t-primary-bg)',
                color: 'var(--t-primary-fg)',
              }}
            >
              Fetch from ExamWeb
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Declared Semesters */}
            {results?.semesters.map((sem) => {
              const open = expandedSem === sem.semester;
              const semMeta = stats?.semSeries.find((s) => s.semester === sem.semester);
              return (
                <div
                  key={sem.semester}
                  className="rounded-[12px] overflow-hidden"
                  style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
                >
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setExpandedSem(open ? null : sem.semester)}
                    className="w-full px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 text-left row-hover cursor-pointer"
                  >
                    <span className="text-[14px] font-semibold">Semester {sem.semester}</span>
                    <span
                      className="text-xs font-mono-num flex items-center gap-2.5 sm:gap-3.5"
                      style={{ color: 'var(--t-ink-2)' }}
                    >
                      <span className="hidden sm:inline">
                        {semMeta?.totalMarks ?? 0}/{semMeta?.maxMarks ?? 0}
                      </span>
                      <span>{sem.credits} cr</span>
                      <span style={{ color: 'var(--t-accent)', fontWeight: 500 }}>
                        SGPA {sem.sgpa?.toFixed(2) ?? '—'}
                      </span>
                      <ChevronRight
                        size={14}
                        strokeWidth={1.5}
                        className={open ? 'rotate-90 transition-transform duration-150' : 'transition-transform duration-150'}
                        style={{ color: 'var(--t-ink-3)' }}
                      />
                    </span>
                  </button>

                  {open && (
                    <div style={{ borderTop: '1px solid var(--t-line)' }}>
                      {/* Mobile stacked rows (<640px) — zero horizontal hunting */}
                      <div className="sm:hidden">
                        {sem.subjects.map((sub, i) => {
                          const iv = parseNum(sub.internal);
                          const ev = parseNum(sub.external);
                          const tot = parseNum(sub.total);
                          const splitKind = classifyPaperSplit(iv, ev, tot);
                          return (
                            <div
                              key={sub.paperCode}
                              className="px-4 py-3 space-y-1.5"
                              style={{ borderTop: i > 0 ? '1px solid var(--t-line)' : undefined }}
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <div className="text-[13px] font-medium leading-snug">
                                    {sub.paperTitle}
                                  </div>
                                  <div className="text-[11px] font-mono-num mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
                                    {sub.paperCode}
                                    {sub.credits !== null ? ` · ${sub.credits} cr` : ''}
                                  </div>
                                </div>
                                <div className="text-right shrink-0">
                                  <div
                                    className="text-[14px] font-mono-num font-semibold"
                                    style={{ color: gradeToneColor(sub.grade, sub.passed) }}
                                  >
                                    {sub.grade ?? '—'}
                                  </div>
                                  <div className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                                    GP {sub.gradePoint ?? '—'}
                                  </div>
                                </div>
                              </div>
                              <div
                                className="flex items-center justify-between gap-2 text-[11.5px] font-mono-num"
                                style={{ color: 'var(--t-ink-2)' }}
                              >
                                <span style={{ color: 'var(--t-ink-3)' }}>
                                  {splitKind === 'external-only'
                                    ? `Ext ${sub.external || '—'} (100-pt)`
                                    : splitKind === 'internal-only'
                                      ? `Int ${sub.internal || '—'} (continuous)`
                                      : `Int ${sub.internal || '—'} · Ext ${sub.external || '—'}`}
                                </span>
                                <span className="font-medium" style={{ color: 'var(--t-ink-1)' }}>
                                  {sub.total ?? '—'}/100
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Desktop / Tablet hairline table (>=640px) */}
                      <div className="hidden sm:block overflow-x-auto subtle-scroll">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr style={{ color: 'var(--t-ink-3)', borderBottom: '1px solid var(--t-line)' }}>
                              <th className="py-2.5 px-5 font-medium">Paper</th>
                              <th className="py-2.5 px-3 font-medium text-right w-16">Int</th>
                              <th className="py-2.5 px-3 font-medium text-right w-16">Ext</th>
                              <th className="py-2.5 px-3 font-medium text-right w-24">Total / 100</th>
                              <th className="py-2.5 px-3 font-medium text-right w-14">GP</th>
                              <th className="py-2.5 px-5 font-medium text-right w-16">Grade</th>
                            </tr>
                          </thead>
                          <tbody>
                            {sem.subjects.map((sub, i) => {
                              const iv = parseNum(sub.internal);
                              const ev = parseNum(sub.external);
                              const tot = parseNum(sub.total);
                              const splitKind = classifyPaperSplit(iv, ev, tot);
                              return (
                                <tr
                                  key={sub.paperCode}
                                  style={{ borderTop: i > 0 ? '1px solid var(--t-line)' : undefined }}
                                >
                                  <td className="py-3 px-5">
                                    <div className="text-[12.5px] font-medium leading-snug">{sub.paperTitle}</div>
                                    <div className="text-[11px] font-mono-num mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
                                      {sub.paperCode}
                                      {sub.credits !== null ? ` · ${sub.credits} cr` : ''}
                                      {splitKind === 'external-only' ? ' · 100-pt eval' : ''}
                                      {splitKind === 'internal-only' ? ' · Continuous eval' : ''}
                                    </div>
                                  </td>
                                  <td className="py-3 px-3 text-right font-mono-num" style={{ color: 'var(--t-ink-2)' }}>
                                    {splitKind === 'external-only' ? '—' : sub.internal || '—'}
                                  </td>
                                  <td className="py-3 px-3 text-right font-mono-num" style={{ color: 'var(--t-ink-2)' }}>
                                    {splitKind === 'internal-only' ? '—' : sub.external || '—'}
                                  </td>
                                  <td className="py-3 px-3 text-right font-mono-num font-medium" style={{ color: 'var(--t-ink-1)' }}>
                                    {sub.total ?? '—'}
                                  </td>
                                  <td className="py-3 px-3 text-right font-mono-num" style={{ color: 'var(--t-ink-2)' }}>
                                    {sub.gradePoint ?? '—'}
                                  </td>
                                  <td
                                    className="py-3 px-5 text-right font-mono-num font-semibold"
                                    style={{ color: gradeToneColor(sub.grade, sub.passed) }}
                                  >
                                    {sub.grade ?? '—'}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {/* Pending Internals-Only Semester (e.g. Semester 3) */}
            {showPendingSemester && pendingSummary && (
              <div
                className="rounded-[12px]"
                style={{
                  backgroundColor: 'var(--t-surface)',
                  border: `1px solid ${ACCENT_BORDER}`,
                }}
              >
                <div className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <button
                    type="button"
                    aria-expanded={expandedSem === draftSem}
                    onClick={() => setExpandedSem(expandedSem === draftSem ? null : draftSem)}
                    className="flex flex-wrap items-center gap-2 text-left cursor-pointer"
                  >
                    <span className="text-[14px] font-semibold">Semester {draftSem}</span>
                    <span
                      className="text-[11px] px-2 py-0.5 rounded-full font-medium"
                      style={{ backgroundColor: ACCENT_WASH, color: 'var(--t-accent)' }}
                    >
                      External marks not out yet
                    </span>
                    <ChevronRight
                      size={14}
                      strokeWidth={1.5}
                      className={
                        expandedSem === draftSem
                          ? 'rotate-90 transition-transform duration-150 sm:ml-1'
                          : 'transition-transform duration-150 sm:ml-1'
                      }
                      style={{ color: 'var(--t-ink-3)' }}
                    />
                  </button>

                  <div className="flex flex-wrap items-center justify-between sm:justify-end gap-x-3.5 gap-y-1.5 text-xs font-mono-num">
                    <span style={{ color: 'var(--t-ink-2)' }}>
                      Int {pendingSummary.intSum}/{pendingSummary.intMax}
                    </span>
                    <span style={{ color: 'var(--t-accent)' }}>
                      Target {pendingSummary.targetSgpa?.toFixed(2) ?? '—'}
                      {pendingSummary.projectedCgpa !== null
                        ? ` → CGPA ${pendingSummary.projectedCgpa.toFixed(2)}`
                        : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (!editingInternals && expandedSem !== draftSem) {
                          setExpandedSem(draftSem);
                        }
                        setEditingInternals((e) => !e);
                      }}
                      className="h-8 sm:h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 row-hover cursor-pointer"
                      style={{
                        border: '1px solid var(--t-line)',
                        color: editingInternals ? 'var(--t-accent)' : 'var(--t-ink-2)',
                      }}
                      aria-label={editingInternals ? 'Finish editing internal marks' : 'Edit internal marks'}
                    >
                      <Pencil size={12} strokeWidth={1.5} />
                      <span>{editingInternals ? 'Done' : 'Edit'}</span>
                    </button>
                  </div>
                </div>

                {expandedSem === draftSem && (
                  <div style={{ borderTop: '1px solid var(--t-line)' }}>
                    {/* Mobile stacked rows (<640px) */}
                    <div className="sm:hidden">
                      {draftRows.map((row, idx) => {
                        const maxExt = Math.max(1, row.maxTotal - row.maxInternal);
                        const chosenGrade = targetGrades[row.paperCode] ?? 'O';
                        const meta = getGradeMeta(chosenGrade);
                        const neededExt = Math.ceil(meta.min - row.internal);
                        const unreachable = neededExt > maxExt;
                        const locked = neededExt <= 0;

                        return (
                          <div
                            key={`${row.paperCode}-${idx}`}
                            className="px-4 py-3.5 space-y-2.5"
                            style={{ borderTop: idx > 0 ? '1px solid var(--t-line)' : undefined }}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                {editingInternals ? (
                                  <input
                                    value={row.paperTitle}
                                    aria-label={`Subject title for ${row.paperCode}`}
                                    onChange={(e) =>
                                      setDraftRows((prev) =>
                                        prev.map((r, i) =>
                                          i === idx ? { ...r, paperTitle: e.target.value } : r
                                        )
                                      )
                                    }
                                    className="w-full h-8 px-2 rounded-[6px] text-[13px] font-medium"
                                    style={{
                                      backgroundColor: 'var(--t-bg)',
                                      border: '1px solid var(--t-line-strong)',
                                      color: 'var(--t-ink-1)',
                                    }}
                                  />
                                ) : (
                                  <div className="text-[13px] font-medium leading-snug">
                                    {row.paperTitle}
                                  </div>
                                )}
                                <div className="text-[11px] font-mono-num mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
                                  {row.paperCode} · {row.credits} cr
                                </div>
                              </div>
                              {editingInternals && (
                                <button
                                  type="button"
                                  onClick={() => setDraftRows((prev) => prev.filter((_, i) => i !== idx))}
                                  className="h-8 w-8 rounded-[6px] flex items-center justify-center row-hover cursor-pointer shrink-0"
                                  style={{ color: 'var(--t-ink-3)' }}
                                  aria-label={`Remove ${row.paperTitle}`}
                                >
                                  <Trash2 size={13} strokeWidth={1.5} />
                                </button>
                              )}
                            </div>

                            <div className="grid grid-cols-3 gap-2 items-end text-xs">
                              <div className="space-y-1">
                                <span className="block text-[11px]" style={{ color: 'var(--t-ink-3)' }}>
                                  Int /{row.maxInternal}
                                </span>
                                {editingInternals ? (
                                  <input
                                    type="number"
                                    min={0}
                                    max={row.maxInternal}
                                    value={row.internal}
                                    aria-label={`Internal marks for ${row.paperTitle}`}
                                    onChange={(e) => {
                                      const v = Math.max(
                                        0,
                                        Math.min(row.maxInternal, Number(e.target.value) || 0)
                                      );
                                      setDraftRows((prev) =>
                                        prev.map((r, i) => (i === idx ? { ...r, internal: v } : r))
                                      );
                                    }}
                                    className="w-full h-8 px-2 rounded-[6px] font-mono-num"
                                    style={{
                                      backgroundColor: 'var(--t-bg)',
                                      border: '1px solid var(--t-line-strong)',
                                      color: 'var(--t-accent)',
                                    }}
                                  />
                                ) : (
                                  <div
                                    className="h-8 flex items-center font-mono-num font-semibold text-[13px]"
                                    style={{ color: 'var(--t-accent)' }}
                                  >
                                    {row.internal}
                                  </div>
                                )}
                              </div>

                              <div className="space-y-1">
                                <span className="block text-[11px]" style={{ color: 'var(--t-ink-3)' }}>
                                  Ext needed
                                </span>
                                <div
                                  className="h-8 flex items-center font-mono-num font-medium text-[12px]"
                                  style={{
                                    color: unreachable
                                      ? 'var(--t-danger)'
                                      : locked
                                        ? 'var(--t-ok)'
                                        : neededExt >= maxExt * 0.85
                                          ? 'var(--t-warn)'
                                          : 'var(--t-ink-1)',
                                  }}
                                >
                                  {locked
                                    ? '0 (safe)'
                                    : unreachable
                                      ? `${neededExt}/${maxExt} (!)`
                                      : `${neededExt}/${maxExt}`}
                                </div>
                              </div>

                              <div className="space-y-1">
                                <span className="block text-[11px]" style={{ color: 'var(--t-ink-3)' }}>
                                  Target
                                </span>
                                <Select
                                  value={chosenGrade}
                                  onChange={(val) =>
                                    setTargetGrades((prev) => ({ ...prev, [row.paperCode]: val }))
                                  }
                                  options={TARGET_GRADE_OPTIONS}
                                  size="sm"
                                  align="right"
                                  className="w-full h-8"
                                  ariaLabel={`Target grade for ${row.paperTitle}`}
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop / Tablet hairline table (>=640px) */}
                    <div className="hidden sm:block overflow-x-auto subtle-scroll">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr style={{ color: 'var(--t-ink-3)', borderBottom: '1px solid var(--t-line)' }}>
                            <th className="py-2.5 px-5 font-medium">Paper</th>
                            <th className="py-2.5 px-3 font-medium text-right w-24">
                              Int {draftRows[0] ? `/ ${draftRows[0].maxInternal}` : '/ 40'}
                            </th>
                            <th className="py-2.5 px-3 font-medium text-right w-40">
                              {uniformMaxExt !== null ? `Ext needed (/${uniformMaxExt})` : 'Ext needed'}
                            </th>
                            <th className="py-2.5 px-5 font-medium text-right w-36">Target Grade</th>
                            {editingInternals && <th className="py-2.5 px-2 w-10" />}
                          </tr>
                        </thead>
                        <tbody>
                          {draftRows.map((row, idx) => {
                            const maxExt = Math.max(1, row.maxTotal - row.maxInternal);
                            const chosenGrade = targetGrades[row.paperCode] ?? 'O';
                            const meta = getGradeMeta(chosenGrade);
                            const neededExt = Math.ceil(meta.min - row.internal);
                            const unreachable = neededExt > maxExt;
                            const locked = neededExt <= 0;

                            return (
                              <tr
                                key={`${row.paperCode}-${idx}`}
                                style={{ borderTop: idx > 0 ? '1px solid var(--t-line)' : undefined }}
                              >
                                <td className="py-3 px-5">
                                  {editingInternals ? (
                                    <input
                                      value={row.paperTitle}
                                      aria-label={`Subject title for ${row.paperCode}`}
                                      onChange={(e) =>
                                        setDraftRows((prev) =>
                                          prev.map((r, i) =>
                                            i === idx ? { ...r, paperTitle: e.target.value } : r
                                          )
                                        )
                                      }
                                      className="bg-transparent font-medium w-full outline-none rounded-[4px] px-1 -ml-1"
                                      style={{ color: 'var(--t-ink-1)' }}
                                    />
                                  ) : (
                                    <div className="text-[12.5px] font-medium leading-snug">
                                      {row.paperTitle}
                                    </div>
                                  )}
                                  <div className="text-[11px] font-mono-num mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
                                    {row.paperCode} · {row.credits} cr
                                  </div>
                                </td>
                                <td className="py-3 px-3 text-right font-mono-num">
                                  {editingInternals ? (
                                    <input
                                      type="number"
                                      min={0}
                                      max={row.maxInternal}
                                      value={row.internal}
                                      aria-label={`Internal marks for ${row.paperTitle}`}
                                      onChange={(e) => {
                                        const v = Math.max(
                                          0,
                                          Math.min(row.maxInternal, Number(e.target.value) || 0)
                                        );
                                        setDraftRows((prev) =>
                                          prev.map((r, i) => (i === idx ? { ...r, internal: v } : r))
                                        );
                                      }}
                                      className="w-16 h-7 px-2 rounded-[5px] text-right font-mono-num bg-transparent"
                                      style={{
                                        border: '1px solid var(--t-line-strong)',
                                        color: 'var(--t-accent)',
                                      }}
                                    />
                                  ) : (
                                    <span style={{ color: 'var(--t-accent)', fontWeight: 600 }}>
                                      {row.internal}
                                    </span>
                                  )}
                                </td>
                                <td
                                  className="py-3 px-3 text-right font-mono-num font-medium"
                                  style={{
                                    color: unreachable
                                      ? 'var(--t-danger)'
                                      : locked
                                        ? 'var(--t-ok)'
                                        : neededExt >= maxExt * 0.85
                                          ? 'var(--t-warn)'
                                          : 'var(--t-ink-1)',
                                  }}
                                >
                                  {locked
                                    ? '0 (locked)'
                                    : unreachable
                                      ? `${neededExt}/${maxExt} (unreachable)`
                                      : `${neededExt}/${maxExt}`}
                                </td>
                                <td className="py-2.5 px-5 text-right">
                                  <div className="inline-block w-[112px]">
                                    <Select
                                      value={chosenGrade}
                                      onChange={(val) =>
                                        setTargetGrades((prev) => ({ ...prev, [row.paperCode]: val }))
                                      }
                                      options={TARGET_GRADE_OPTIONS}
                                      size="sm"
                                      align="right"
                                      ariaLabel={`Target grade for ${row.paperTitle}`}
                                    />
                                  </div>
                                </td>
                                {editingInternals && (
                                  <td className="py-3 px-2 text-right">
                                    <button
                                      type="button"
                                      onClick={() => setDraftRows((prev) => prev.filter((_, i) => i !== idx))}
                                      className="p-1.5 rounded-[5px] row-hover cursor-pointer"
                                      style={{ color: 'var(--t-ink-3)' }}
                                      aria-label={`Remove ${row.paperTitle}`}
                                    >
                                      <Trash2 size={12} strokeWidth={1.5} />
                                    </button>
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {editingInternals && (
                      <div
                        className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                        style={{ borderTop: '1px solid var(--t-line)' }}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setDraftRows((prev) => [
                              ...prev,
                              {
                                paperCode: `SUB-${prev.length + 1}`,
                                paperTitle: 'New Subject',
                                credits: 4,
                                semester: draftSem,
                                internal: 32,
                                maxInternal: 40,
                                maxTotal: 100,
                                source: 'manual',
                              },
                            ])
                          }
                          className="h-8 sm:h-7 px-3 rounded-[6px] flex items-center gap-1.5 row-hover cursor-pointer"
                          style={{ border: '1px solid var(--t-line)', color: 'var(--t-ink-2)' }}
                        >
                          <Plus size={12} strokeWidth={1.5} />
                          <span>Add subject</span>
                        </button>
                        <button
                          type="button"
                          disabled={savingInternals}
                          onClick={() => void handleSaveInternals()}
                          className="h-8 sm:h-7 px-3.5 rounded-[6px] flex items-center gap-1.5 font-medium cursor-pointer disabled:opacity-50"
                          style={{
                            backgroundColor: 'var(--t-primary-bg)',
                            color: 'var(--t-primary-fg)',
                          }}
                        >
                          <Save size={12} strokeWidth={1.5} />
                          <span>{savingInternals ? 'Saving…' : 'Save internal marks'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* SECTION 2: ANALYTICS (Spacious, Editorial, Zero Cramping) */}
      {stats && (
        <section className="space-y-6 pt-8" style={{ borderTop: '1px solid var(--t-line)' }}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-[15px] font-semibold tracking-[-0.015em] m-0">Analytics</h3>
            <span className="text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
              {stats.allSubjects.length} declared papers across {stats.semSeries.length}{' '}
              {stats.semSeries.length === 1 ? 'semester' : 'semesters'}
            </span>
          </div>

          {/* A. Unified KPI Summary Strip (single hairline surface, 2x2 mobile / 4-col desktop) */}
          <div
            className="rounded-[12px] overflow-hidden grid grid-cols-2 lg:grid-cols-4"
            style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
          >
            {/* CGPA */}
            <div
              className="p-4 sm:p-5 space-y-1.5 border-r border-b lg:border-b-0"
              style={{ borderColor: 'var(--t-line)' }}
            >
              <div className="text-[11.5px]" style={{ color: 'var(--t-ink-3)' }}>
                Cumulative CGPA
              </div>
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span
                  className="text-[26px] sm:text-[28px] leading-none font-semibold font-mono-num"
                  style={{ color: 'var(--t-accent)' }}
                >
                  {stats.cgpa !== null ? stats.cgpa.toFixed(2) : '—'}
                </span>
                {stats.deltaSgpa !== null && stats.prevSemNum !== null && (
                  <span
                    className="inline-flex items-center gap-0.5 text-[11px] font-mono-num font-medium"
                    style={{ color: stats.deltaSgpa >= 0 ? 'var(--t-ok)' : 'var(--t-danger)' }}
                    title={`SGPA change vs Semester ${stats.prevSemNum}`}
                  >
                    {stats.deltaSgpa >= 0 ? (
                      <ArrowUpRight size={12} strokeWidth={1.5} />
                    ) : (
                      <ArrowDownRight size={12} strokeWidth={1.5} />
                    )}
                    {Math.abs(stats.deltaSgpa).toFixed(2)} vs Sem {stats.prevSemNum}
                  </span>
                )}
              </div>
              <div className="text-[11.5px] leading-snug" style={{ color: 'var(--t-ink-3)' }}>
                {stats.division ?? 'GGSIPU 10-pt scale'}
              </div>
            </div>

            {/* Overall % */}
            <div
              className="p-4 sm:p-5 space-y-1.5 border-b lg:border-b-0 lg:border-r"
              style={{ borderColor: 'var(--t-line)' }}
            >
              <div className="text-[11.5px]" style={{ color: 'var(--t-ink-3)' }}>
                Overall percentage
              </div>
              <div className="text-[26px] sm:text-[28px] leading-none font-semibold font-mono-num">
                {stats.percentage !== null ? `${stats.percentage}%` : '—'}
              </div>
              <div className="text-[11.5px] font-mono-num leading-snug" style={{ color: 'var(--t-ink-3)' }}>
                {stats.intAvgPct !== null && stats.extAvgPct !== null
                  ? `Int ${stats.intAvgPct}% · Ext ${stats.extAvgPct}%`
                  : 'Aggregate marks ratio'}
              </div>
            </div>

            {/* Total Marks */}
            <div
              className="p-4 sm:p-5 space-y-1.5 border-r"
              style={{ borderColor: 'var(--t-line)' }}
            >
              <div className="text-[11.5px]" style={{ color: 'var(--t-ink-3)' }}>
                Total marks
              </div>
              <div className="text-[22px] sm:text-[26px] leading-none font-semibold font-mono-num flex flex-wrap items-baseline gap-x-1.5">
                <span>{stats.totalMarks.toLocaleString()}</span>
                <span className="text-[12.5px] font-normal" style={{ color: 'var(--t-ink-3)' }}>
                  / {stats.maxMarks.toLocaleString()}
                </span>
              </div>
              <div className="text-[11.5px] leading-snug" style={{ color: 'var(--t-ink-3)' }}>
                {stats.allSubjects.length} declared papers
              </div>
            </div>

            {/* Credits & Backlogs */}
            <div className="p-4 sm:p-5 space-y-1.5">
              <div className="text-[11.5px]" style={{ color: 'var(--t-ink-3)' }}>
                Credits earned
              </div>
              <div className="text-[26px] sm:text-[28px] leading-none font-semibold font-mono-num flex items-baseline gap-1.5">
                <span>{stats.earnedCredits}</span>
                <span className="text-[12.5px] font-normal" style={{ color: 'var(--t-ink-3)' }}>
                  / {stats.totalCredits}
                </span>
              </div>
              <div
                className="text-[11.5px] leading-snug"
                style={{ color: stats.backlogCount > 0 ? 'var(--t-danger)' : 'var(--t-ok)' }}
              >
                {stats.backlogCount > 0
                  ? `${stats.backlogCount} backlog${stats.backlogCount === 1 ? '' : 's'}`
                  : 'All clear · 0 backlogs'}
              </div>
            </div>
          </div>

          {/* B. Interactive SGPA & CGPA Trajectory (Full-width spacious panel) */}
          <div
            className="rounded-[12px] p-5 sm:p-6 space-y-5"
            style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
          >
            <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
              <div className="space-y-1">
                <h4 className="text-[14px] font-semibold tracking-[-0.01em] m-0">
                  SGPA &amp; CGPA Trajectory
                </h4>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px]" style={{ color: 'var(--t-ink-3)' }}>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="w-2.5 h-2.5 rounded-[2px] inline-block"
                      style={{ backgroundColor: ACCENT_BAR_SOFT, border: `1px solid var(--t-accent)` }}
                    />
                    SGPA
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="w-3 h-[2px] inline-block rounded-full"
                      style={{ backgroundColor: 'var(--t-ink-1)' }}
                    />
                    Running CGPA
                  </span>
                  {showPendingSemester && showProjected && (
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-[2px] inline-block"
                        style={{ border: '1.5px dashed var(--t-accent)' }}
                      />
                      Projected Sem {draftSem}
                    </span>
                  )}
                </div>
              </div>

              {showPendingSemester && (
                <button
                  type="button"
                  aria-pressed={showProjected}
                  onClick={() => setShowProjected((v) => !v)}
                  className="self-start h-8 px-3 rounded-[7px] text-xs font-medium cursor-pointer transition-colors ease-triage"
                  style={{
                    backgroundColor: showProjected ? ACCENT_WASH : 'var(--t-bg)',
                    border: `1px solid ${showProjected ? ACCENT_BORDER : 'var(--t-line)'}`,
                    color: showProjected ? 'var(--t-accent)' : 'var(--t-ink-2)',
                  }}
                >
                  {showProjected ? `Showing Sem ${draftSem} target` : `Overlay Sem ${draftSem} target`}
                </button>
              )}
            </div>

            {/* Responsive measured chart stage */}
            <div ref={chartContainerRef} className="relative w-full" style={{ height: `${chartH}px` }}>
              <svg
                width={chartWidth}
                height={chartH}
                viewBox={`0 0 ${chartWidth} ${chartH}`}
                className="block w-full h-full select-none"
                role="img"
                aria-label="SGPA and CGPA progression across semesters"
              >
                {/* Horizontal gridlines + Y ticks */}
                {chartDomain.ticks.map((tick) => {
                  const y = toY(tick);
                  return (
                    <g key={tick}>
                      <line
                        x1={padL}
                        x2={chartWidth - padR}
                        y1={y}
                        y2={y}
                        stroke="var(--t-line)"
                        strokeWidth={1}
                      />
                      <text
                        x={padL - 8}
                        y={y + 4}
                        textAnchor="end"
                        fill="var(--t-ink-3)"
                        fontSize={11}
                        fontFamily="var(--font-mono)"
                      >
                        {Number.isInteger(tick) ? tick : tick.toFixed(1)}
                      </text>
                    </g>
                  );
                })}

                {/* SGPA Columns */}
                {chartLayout.map(({ point, cx, barW, sgpaY, cgpaY }) => {
                  const isActive = activeChartPoint?.semester === point.semester;
                  const barH = Math.max(4, padT + innerH - sgpaY);
                  const labelNearDot =
                    point.cumulativeCgpa !== null && Math.abs(cgpaY - (sgpaY - 12)) < 18;
                  const sgpaLabelY =
                    labelNearDot && barH >= 32 ? sgpaY + 18 : Math.max(14, sgpaY - 8);
                  return (
                    <g key={`bar-${point.semester}`}>
                      <rect
                        x={cx - barW / 2}
                        y={sgpaY}
                        width={barW}
                        height={barH}
                        rx={5}
                        fill={
                          point.isProjected
                            ? 'transparent'
                            : isActive
                              ? 'color-mix(in srgb, var(--t-accent) 34%, transparent)'
                              : ACCENT_BAR_SOFT
                        }
                        stroke="var(--t-accent)"
                        strokeWidth={point.isProjected ? 1.5 : isActive ? 1.5 : 1}
                        strokeDasharray={point.isProjected ? '4 3' : undefined}
                      />
                      <text
                        x={cx}
                        y={sgpaLabelY}
                        textAnchor="middle"
                        fill={point.isProjected ? 'var(--t-accent)' : 'var(--t-ink-1)'}
                        fontSize={11.5}
                        fontWeight={isActive ? 600 : 500}
                        fontFamily="var(--font-mono)"
                      >
                        {point.sgpa !== null ? point.sgpa.toFixed(2) : '—'}
                      </text>
                      <text
                        x={cx}
                        y={chartH - 14}
                        textAnchor="middle"
                        fill={isActive ? 'var(--t-ink-1)' : 'var(--t-ink-3)'}
                        fontSize={11.5}
                        fontWeight={isActive ? 600 : 400}
                        fontFamily="var(--font-sans)"
                      >
                        {point.isProjected ? `Sem ${point.semester}*` : `Sem ${point.semester}`}
                      </text>
                    </g>
                  );
                })}

                {/* Declared Running CGPA Line */}
                {declaredNodes.length > 1 && (
                  <polyline
                    fill="none"
                    stroke="var(--t-ink-1)"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={declaredNodes.map((n) => `${n.cx},${n.cgpaY}`).join(' ')}
                  />
                )}

                {/* Projected dashed segment from last declared to pending semester */}
                {lastDeclaredNode && projectedNode && (
                  <line
                    x1={lastDeclaredNode.cx}
                    y1={lastDeclaredNode.cgpaY}
                    x2={projectedNode.cx}
                    y2={projectedNode.cgpaY}
                    stroke="var(--t-accent)"
                    strokeWidth={1.75}
                    strokeDasharray="4 4"
                    strokeLinecap="round"
                  />
                )}

                {/* CGPA Marker Dots */}
                {chartLayout.map(({ point, cx, cgpaY }) => {
                  if (point.cumulativeCgpa === null) return null;
                  const isActive = activeChartPoint?.semester === point.semester;
                  return (
                    <circle
                      key={`dot-${point.semester}`}
                      cx={cx}
                      cy={cgpaY}
                      r={isActive ? 5 : 4}
                      fill={point.isProjected ? 'var(--t-bg)' : 'var(--t-accent)'}
                      stroke={point.isProjected ? 'var(--t-accent)' : 'var(--t-bg)'}
                      strokeWidth={point.isProjected ? 2 : 1.75}
                    />
                  );
                })}
              </svg>

              {/* Accessible interactive hit-targets per semester column */}
              {chartLayout.map(({ point, slotLeft, slotW }) => {
                const isActive = activeChartPoint?.semester === point.semester;
                return (
                  <button
                    key={`hit-${point.semester}`}
                    type="button"
                    aria-pressed={isActive}
                    aria-label={`Inspect Semester ${point.semester}${point.isProjected ? ' projection' : ''}: SGPA ${point.sgpa?.toFixed(2) ?? 'unavailable'}, CGPA ${point.cumulativeCgpa?.toFixed(2) ?? 'unavailable'}`}
                    onClick={() => setSelectedChartSem(point.semester)}
                    onMouseEnter={() => setSelectedChartSem(point.semester)}
                    onFocus={() => setSelectedChartSem(point.semester)}
                    className="absolute top-0 bottom-0 cursor-pointer rounded-[8px] focus-visible:outline-offset-[-2px]"
                    style={{
                      left: `${slotLeft}px`,
                      width: `${slotW}px`,
                      backgroundColor: 'transparent',
                    }}
                  />
                );
              })}
            </div>

            {/* Selected semester readout bar */}
            {activeChartPoint && (
              <motion.div
                key={activeChartPoint.semester}
                initial={prefersReducedMotion ? false : { opacity: 0, y: 3 }}
                animate={{ opacity: 1, y: 0 }}
                transition={VIEW_TRANSITION}
                className="pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                style={{ borderTop: '1px solid var(--t-line)' }}
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[13px]">
                      Semester {activeChartPoint.semester}
                    </span>
                    {activeChartPoint.isProjected && (
                      <span
                        className="text-[11px] px-2 py-0.5 rounded-full font-medium"
                        style={{ backgroundColor: ACCENT_WASH, color: 'var(--t-accent)' }}
                      >
                        Projected from Marksheets targets
                      </span>
                    )}
                  </div>
                  <div className="text-[11.5px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                    {activeChartPoint.isProjected
                      ? `Internals ${activeChartPoint.intSum ?? 0}/${activeChartPoint.intMax ?? 0}${activeChartPoint.targetBreakdown ? ` · Targets: ${activeChartPoint.targetBreakdown}` : ''}`
                      : `Marks ${activeChartPoint.totalMarks?.toLocaleString() ?? '—'} / ${activeChartPoint.maxMarks?.toLocaleString() ?? '—'}${activeChartPoint.percentage !== null ? ` (${activeChartPoint.percentage}%)` : ''}`}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 font-mono-num">
                  <div>
                    <span className="text-[11px] block" style={{ color: 'var(--t-ink-3)' }}>
                      Credits
                    </span>
                    <span className="font-medium">{activeChartPoint.credits}</span>
                  </div>
                  <div>
                    <span className="text-[11px] block" style={{ color: 'var(--t-ink-3)' }}>
                      {activeChartPoint.isProjected ? 'Target SGPA' : 'SGPA'}
                    </span>
                    <span className="font-semibold" style={{ color: 'var(--t-accent)' }}>
                      {activeChartPoint.sgpa?.toFixed(2) ?? '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] block" style={{ color: 'var(--t-ink-3)' }}>
                      {activeChartPoint.isProjected ? 'Projected CGPA' : 'Running CGPA'}
                    </span>
                    <span className="font-semibold" style={{ color: 'var(--t-ink-1)' }}>
                      {activeChartPoint.cumulativeCgpa?.toFixed(2) ?? '—'}
                    </span>
                  </div>
                  {activeChartPoint.isProjected && (
                    <button
                      type="button"
                      onClick={() => {
                        autoExpandedRef.current = true;
                        setExpandedSem(draftSem);
                        marksheetsSectionRef.current?.scrollIntoView({
                          behavior: prefersReducedMotion ? 'auto' : 'smooth',
                          block: 'start',
                        });
                      }}
                      className="text-xs font-sans underline underline-offset-4 cursor-pointer"
                      style={{ color: 'var(--t-accent)' }}
                    >
                      Adjust targets
                    </button>
                  )}
                </div>
              </motion.div>
            )}
          </div>

          {/* C. Grade Distribution & Credit Weighting (Spacious panel) */}
          <div
            className="rounded-[12px] p-5 sm:p-6 space-y-5"
            style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
          >
            <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
              <div>
                <h4 className="text-[14px] font-semibold tracking-[-0.01em] m-0">
                  Grade Distribution &amp; Credit Share
                </h4>
                <p className="text-[11.5px] m-0 mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
                  How papers and credits distribute across GGSIPU grade bands
                </p>
              </div>
              {stats.totalGradedPapers > 0 && (
                <div className="text-xs font-mono-num" style={{ color: 'var(--t-ink-2)' }}>
                  O + A+:{' '}
                  <strong style={{ color: 'var(--t-accent)' }}>
                    {Math.round((stats.topTierCount / stats.totalGradedPapers) * 100)}%
                  </strong>{' '}
                  of papers
                  {stats.totalDistCredits > 0
                    ? ` · ${Math.round((stats.topTierCredits / stats.totalDistCredits) * 100)}% of credits`
                    : ''}
                </div>
              )}
            </div>

            {/* Proportional horizontal composition strip */}
            {stats.totalGradedPapers > 0 && (
              <div
                className="h-3 w-full rounded-full overflow-hidden flex gap-[2px]"
                style={{ backgroundColor: 'var(--t-bg)' }}
                role="img"
                aria-label="Proportional grade distribution bar"
              >
                {GRADE_ORDER.filter((g) => (stats.gradeDist[g] ?? 0) > 0).map((g) => {
                  const cnt = stats.gradeDist[g] ?? 0;
                  const sharePct = (cnt / stats.totalGradedPapers) * 100;
                  return (
                    <div
                      key={g}
                      title={`${g}: ${cnt} paper${cnt === 1 ? '' : 's'} (${Math.round(sharePct)}%)`}
                      className="h-full first:rounded-l-full last:rounded-r-full"
                      style={{
                        width: `${sharePct}%`,
                        backgroundColor: gradeFillColor(g),
                      }}
                    />
                  );
                })}
              </div>
            )}

            {/* Earned grade rows */}
            {(() => {
              const activeGrades = GRADE_ORDER.filter((g) => (stats.gradeDist[g] ?? 0) > 0);
              const emptyGrades = GRADE_ORDER.filter((g) => (stats.gradeDist[g] ?? 0) === 0);
              const maxCount = Math.max(1, ...activeGrades.map((g) => stats.gradeDist[g] ?? 0));

              return (
                <div className="space-y-4">
                  <div className="space-y-3">
                    {activeGrades.map((g) => {
                      const cnt = stats.gradeDist[g] ?? 0;
                      const cr = stats.gradeCredits[g] ?? 0;
                      const paperPct =
                        stats.totalGradedPapers > 0
                          ? Math.round((cnt / stats.totalGradedPapers) * 100)
                          : 0;
                      const crPct =
                        stats.totalDistCredits > 0
                          ? Math.round((cr / stats.totalDistCredits) * 100)
                          : null;
                      const barPct = (cnt / maxCount) * 100;

                      return (
                        <div
                          key={g}
                          className="grid grid-cols-[36px_1fr_auto] sm:grid-cols-[44px_64px_1fr_170px] items-center gap-3 text-xs"
                        >
                          <span
                            className="font-mono-num font-semibold text-[13px]"
                            style={{ color: gradeToneColor(g) }}
                          >
                            {g}
                          </span>
                          <span
                            className="hidden sm:inline text-[11px] font-mono-num"
                            style={{ color: 'var(--t-ink-3)' }}
                          >
                            {GRADE_BAND_LABELS[g]}
                          </span>
                          <div
                            className="h-2.5 rounded-full overflow-hidden"
                            style={{ backgroundColor: 'var(--t-bg)' }}
                          >
                            <div
                              className="h-full rounded-full transition-all duration-300 ease-triage"
                              style={{
                                width: `${Math.max(4, barPct)}%`,
                                backgroundColor: gradeFillColor(g),
                              }}
                            />
                          </div>
                          <div className="text-right font-mono-num whitespace-nowrap">
                            <span className="font-medium" style={{ color: 'var(--t-ink-1)' }}>
                              {cnt}
                            </span>
                            <span style={{ color: 'var(--t-ink-3)' }}>
                              {' '}
                              ({paperPct}%)
                              {crPct !== null ? ` · ${cr} cr (${crPct}%)` : ''}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {emptyGrades.length > 0 && (
                    <div
                      className="pt-3 text-[11.5px] flex flex-wrap items-center gap-x-2 gap-y-1"
                      style={{ borderTop: '1px solid var(--t-line)', color: 'var(--t-ink-3)' }}
                    >
                      <span>0 papers in:</span>
                      <span className="font-mono-num">
                        {emptyGrades.map((g) => `${g} (${GRADE_BAND_LABELS[g]})`).join(' · ')}
                      </span>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* D. Internal vs External Breakdown (with Semester switcher pills) */}
          <div
            className="rounded-[12px] p-5 sm:p-6 space-y-5"
            style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="space-y-1">
                <h4 className="text-[14px] font-semibold tracking-[-0.01em] m-0">
                  Internal vs External Breakdown
                </h4>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px]" style={{ color: 'var(--t-ink-3)' }}>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="w-2.5 h-2 rounded-[2px] inline-block"
                      style={{ backgroundColor: 'var(--t-accent)' }}
                    />
                    Internal /40
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="w-2.5 h-2 rounded-[2px] inline-block"
                      style={{ backgroundColor: STONE_BAR }}
                    />
                    External /60
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-[2px] h-2.5 inline-block" style={{ backgroundColor: DANGER_LINE }} />
                    Pass 40
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-[2px] h-2.5 inline-block" style={{ backgroundColor: ACCENT_LINE }} />
                    O 90
                  </span>
                </div>
              </div>

              {/* Semester switcher pills */}
              <div
                className="self-start inline-flex flex-wrap items-center gap-1 p-1 rounded-[8px]"
                style={{ backgroundColor: 'var(--t-bg)', border: '1px solid var(--t-line)' }}
                role="group"
                aria-label="Filter breakdown by semester"
              >
                {stats.semSeries.map((sem) => {
                  const active = activeBreakdownFilter === sem.semester;
                  return (
                    <button
                      key={sem.semester}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setBreakdownSem(sem.semester)}
                      className="h-7 px-3 rounded-[6px] text-xs font-medium cursor-pointer transition-colors ease-triage whitespace-nowrap"
                      style={{
                        backgroundColor: active ? 'var(--t-elevated)' : 'transparent',
                        color: active ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                        boxShadow: active ? '0 0 0 1px var(--t-line-strong)' : 'none',
                      }}
                    >
                      Sem {sem.semester}
                    </button>
                  );
                })}
                {stats.semSeries.length > 1 && (
                  <button
                    type="button"
                    aria-pressed={activeBreakdownFilter === 'all'}
                    onClick={() => setBreakdownSem('all')}
                    className="h-7 px-3 rounded-[6px] text-xs font-medium cursor-pointer transition-colors ease-triage whitespace-nowrap"
                    style={{
                      backgroundColor: activeBreakdownFilter === 'all' ? 'var(--t-elevated)' : 'transparent',
                      color: activeBreakdownFilter === 'all' ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                      boxShadow: activeBreakdownFilter === 'all' ? '0 0 0 1px var(--t-line-strong)' : 'none',
                    }}
                  >
                    All
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-6">
              {breakdownGroups.map((group) => (
                <div key={group.semester} className="space-y-4">
                  {activeBreakdownFilter === 'all' && (
                    <div
                      className="pb-1.5 text-xs font-medium font-mono-num"
                      style={{ borderBottom: '1px solid var(--t-line)', color: 'var(--t-ink-3)' }}
                    >
                      Semester {group.semester}
                    </div>
                  )}

                  <div className="space-y-4">
                    {group.subjects.map((sub) => {
                      const iv = sub.internal ?? 0;
                      const ev = sub.external ?? 0;
                      const tot = sub.total ?? iv + ev;
                      const scale = Math.max(100, sub.splitKind === 'custom' ? iv + ev : 100);
                      const intWidth =
                        sub.splitKind === 'external-only'
                          ? 0
                          : Math.min(100, ((sub.splitKind === 'internal-only' ? tot : iv) / scale) * 100);
                      const extWidth =
                        sub.splitKind === 'internal-only'
                          ? 0
                          : Math.min(
                              100 - intWidth,
                              ((sub.splitKind === 'external-only' ? tot : ev) / scale) * 100
                            );
                      const passPos = (40 / scale) * 100;
                      const oPos = (90 / scale) * 100;
                      const pctLine = formatSplitPcts(sub);

                      return (
                        <div key={`${sub.semester}-${sub.paperCode}`} className="space-y-1.5">
                          {/* Row 1: Title + code on left, total + grade on right (never collides on 390px) */}
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="text-[13px] font-medium leading-snug">
                                {sub.paperTitle}
                              </div>
                              <div className="text-[11px] font-mono-num mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
                                {sub.paperCode}
                                {sub.credits !== null ? ` · ${sub.credits} cr` : ''}
                              </div>
                            </div>
                            <div className="text-right shrink-0 font-mono-num">
                              <span
                                className="text-[13px] font-semibold"
                                style={{ color: gradeToneColor(sub.grade, sub.passed) }}
                              >
                                {sub.total ?? tot}/100
                              </span>
                              <span
                                className="ml-1.5 text-[12px] font-semibold"
                                style={{ color: gradeToneColor(sub.grade, sub.passed) }}
                              >
                                {sub.grade ?? '—'}
                              </span>
                            </div>
                          </div>

                          {/* Row 2: Stacked bar + clean split labels */}
                          <div
                            className="relative h-2.5 w-full rounded-full overflow-hidden flex"
                            style={{ backgroundColor: 'var(--t-bg)' }}
                            role="img"
                            aria-label={`${sub.paperTitle}: ${formatSplitSummary(sub)}, total ${sub.total ?? tot} out of 100`}
                          >
                            {intWidth > 0 && (
                              <div
                                className="h-full"
                                style={{ width: `${intWidth}%`, backgroundColor: 'var(--t-accent)' }}
                              />
                            )}
                            {extWidth > 0 && (
                              <div
                                className="h-full"
                                style={{ width: `${extWidth}%`, backgroundColor: STONE_BAR }}
                              />
                            )}
                            <div
                              className="absolute top-0 bottom-0 w-px"
                              style={{ left: `${passPos}%`, backgroundColor: DANGER_LINE }}
                            />
                            <div
                              className="absolute top-0 bottom-0 w-px"
                              style={{ left: `${oPos}%`, backgroundColor: ACCENT_LINE }}
                            />
                          </div>

                          <div
                            className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num"
                            style={{ color: 'var(--t-ink-3)' }}
                          >
                            <span>{formatSplitSummary(sub)}</span>
                            {pctLine && <span>{pctLine}</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {stats.nonSplitCount > 0 && (
              <div
                className="pt-3 text-[11.5px]"
                style={{ borderTop: '1px solid var(--t-line)', color: 'var(--t-ink-3)' }}
              >
                {stats.nonSplitCount} non-40/60 {stats.nonSplitCount === 1 ? 'paper' : 'papers'} (e.g., NUES / 100-pt evaluation) shown proportionally and excluded from the Int/Ext average split.
              </div>
            )}
          </div>

          {/* E. Actionable Insights (2 calm columns on lg:, stacked on mobile) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Credit-Leverage & Standing */}
            <div
              className="p-5 sm:p-6 rounded-[12px] space-y-4"
              style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
            >
              <h4 className="text-[14px] font-semibold tracking-[-0.01em] m-0">
                Credit Leverage &amp; Standing
              </h4>

              <div className="space-y-3 text-xs leading-relaxed">
                {stats.strongest && (
                  <div className="flex items-start justify-between gap-3">
                    <span className="shrink-0" style={{ color: 'var(--t-ink-3)' }}>
                      Strongest paper
                    </span>
                    <div className="text-right min-w-0">
                      <div className="font-medium leading-snug">{stats.strongest.paperTitle}</div>
                      <div className="text-[11px] font-mono-num mt-0.5" style={{ color: 'var(--t-accent)' }}>
                        Sem {stats.strongest.semester} · {stats.strongest.total}/100 ({stats.strongest.grade})
                      </div>
                    </div>
                  </div>
                )}

                {stats.weakest && (
                  <div
                    className="pt-3 flex items-start justify-between gap-3"
                    style={{ borderTop: '1px solid var(--t-line)' }}
                  >
                    <span className="shrink-0" style={{ color: 'var(--t-ink-3)' }}>
                      Lowest paper
                    </span>
                    <div className="text-right min-w-0">
                      <div className="font-medium leading-snug">{stats.weakest.paperTitle}</div>
                      <div className="text-[11px] font-mono-num mt-0.5" style={{ color: 'var(--t-warn)' }}>
                        Sem {stats.weakest.semester} · {stats.weakest.total}/100 ({stats.weakest.grade})
                      </div>
                    </div>
                  </div>
                )}

                {stats.intAvgPct !== null && stats.extAvgPct !== null && (
                  <div
                    className="pt-3 text-xs leading-relaxed"
                    style={{ borderTop: '1px solid var(--t-line)', color: 'var(--t-ink-2)' }}
                  >
                    {stats.intAvgPct - stats.extAvgPct >= 10 ? (
                      <>
                        Internals average{' '}
                        <span className="font-mono-num font-medium" style={{ color: 'var(--t-ink-1)' }}>
                          {stats.intAvgPct}%
                        </span>{' '}
                        vs externals{' '}
                        <span className="font-mono-num font-medium" style={{ color: 'var(--t-ink-1)' }}>
                          {stats.extAvgPct}%
                        </span>{' '}
                        (a {Math.round((stats.intAvgPct - stats.extAvgPct) * 10) / 10} pt gap). End-sem PYQ practice yields the steepest CGPA lift.
                      </>
                    ) : stats.extAvgPct - stats.intAvgPct >= 5 ? (
                      <>
                        Externals average{' '}
                        <span className="font-mono-num font-medium" style={{ color: 'var(--t-ink-1)' }}>
                          {stats.extAvgPct}%
                        </span>{' '}
                        ahead of internals{' '}
                        <span className="font-mono-num font-medium" style={{ color: 'var(--t-ink-1)' }}>
                          {stats.intAvgPct}%
                        </span>
                        . Stronger sessional scores unlock O grades with much less exam risk.
                      </>
                    ) : (
                      <>
                        Balanced split across {stats.splitPaperCount} standard papers:{' '}
                        <span className="font-mono-num font-medium" style={{ color: 'var(--t-ink-1)' }}>
                          {stats.intAvgPct}%
                        </span>{' '}
                        internal vs{' '}
                        <span className="font-mono-num font-medium" style={{ color: 'var(--t-ink-1)' }}>
                          {stats.extAvgPct}%
                        </span>{' '}
                        external.
                      </>
                    )}
                  </div>
                )}

                {pendingSummary && pendingSummary.topLeverage.length > 0 && (
                  <div className="pt-3 space-y-2.5" style={{ borderTop: '1px solid var(--t-line)' }}>
                    <div className="text-[11.5px] font-medium" style={{ color: 'var(--t-ink-2)' }}>
                      Highest-leverage Sem {draftSem} papers
                    </div>
                    <div className="space-y-2">
                      {pendingSummary.topLeverage.map((lp) => {
                        const weightMult = Math.round((lp.credits / pendingSummary.minCredits) * 10) / 10;
                        const unreachable = lp.neededExt > lp.maxExt;
                        return (
                          <div
                            key={lp.paperCode}
                            className="flex items-start justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="font-medium leading-snug">{lp.paperTitle}</div>
                              <div className="text-[11px] font-mono-num mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
                                {lp.paperCode} · {lp.credits} cr
                                {weightMult > 1 ? ` (${weightMult}× lab weight)` : ''}
                              </div>
                            </div>
                            <span
                              className="shrink-0 font-mono-num text-[11px] font-medium whitespace-nowrap"
                              style={{ color: unreachable ? 'var(--t-danger)' : 'var(--t-accent)' }}
                            >
                              {lp.neededExt <= 0
                                ? `${lp.targetGrade} locked`
                                : `${lp.neededExt}/${lp.maxExt} → ${lp.targetGrade}`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Closest Grade Thresholds (Near-Misses) */}
            <div
              className="p-5 sm:p-6 rounded-[12px] space-y-4"
              style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
            >
              <div className="space-y-0.5">
                <h4 className="text-[14px] font-semibold tracking-[-0.01em] m-0">
                  Closest Grade Thresholds
                </h4>
                <p className="text-[11.5px] m-0" style={{ color: 'var(--t-ink-3)' }}>
                  Declared papers nearest to the next grade tier
                </p>
              </div>

              {stats.nearMisses.length === 0 ? (
                <div className="text-xs py-2" style={{ color: 'var(--t-ink-3)' }}>
                  Every scored paper has already reached O (90+).
                </div>
              ) : (
                <div>
                  {stats.nearMisses.map((nm, idx) => (
                    <div
                      key={`${nm.semester}-${nm.paperCode}`}
                      className="flex items-start justify-between gap-3 py-3"
                      style={{ borderTop: idx > 0 ? '1px solid var(--t-line)' : undefined }}
                    >
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-medium leading-snug">{nm.paperTitle}</div>
                        <div className="text-[11px] font-mono-num mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
                          Sem {nm.semester} · {nm.paperCode}
                          {nm.credits !== null ? ` · ${nm.credits} cr` : ''} · {nm.total}/100 ({nm.grade})
                        </div>
                      </div>
                      <span
                        className="font-mono-num text-[11.5px] font-medium shrink-0 px-2 py-0.5 rounded-[5px] whitespace-nowrap"
                        style={{ backgroundColor: ACCENT_WASH, color: 'var(--t-accent)' }}
                      >
                        +{nm.gap} → {nm.nextGrade}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

export default ResultsAnalytics;
