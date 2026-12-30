import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronRight,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Target,
  Trash2,
} from 'lucide-react';
import { formatRelativeTime } from '@triage/shared';
import type { ExamResultsData, InternalMarkRow, InternalMarksData } from '../lib/academics.ts';
import { saveInternalMarks } from '../lib/academics.ts';
import { VIEW_TRANSITION } from '../lib/motion.ts';

interface ResultsAnalyticsProps {
  results: ExamResultsData | null;
  internalMarks: InternalMarksData | null;
  onInternalMarksSaved: (data: InternalMarksData) => void;
  onOpenCaptchaFetch: () => void;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error' | 'warn') => void;
}

type ResultsTab = 'overview' | 'internals' | 'simulator' | 'marksheets';

const GRADE_ORDER = ['O', 'A+', 'A', 'B+', 'B', 'C', 'P', 'F'] as const;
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

function marksToGrade(total: number): { grade: string; gp: number } {
  for (const t of GRADE_THRESHOLDS) {
    if (total >= t.min) return { grade: t.grade, gp: t.gp };
  }
  return { grade: 'F', gp: 0 };
}

function extNeededLabel(internal: number, targetTotal: number, maxExternal: number): { text: string; tone: 'easy' | 'mid' | 'hard' | 'impossible' } {
  const needed = Math.ceil(targetTotal - internal);
  if (needed <= 0) return { text: '0 (locked)', tone: 'easy' };
  if (needed > maxExternal) return { text: `${needed}/${maxExternal} (max)`, tone: 'impossible' };
  if (needed <= maxExternal * 0.6) return { text: `${needed}/${maxExternal}`, tone: 'easy' };
  if (needed <= maxExternal * 0.85) return { text: `${needed}/${maxExternal}`, tone: 'mid' };
  return { text: `${needed}/${maxExternal}`, tone: 'hard' };
}

function parseNum(raw: string | number | null | undefined): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw ?? '').trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  return null;
}

export function ResultsAnalytics({
  results,
  internalMarks,
  onInternalMarksSaved,
  onOpenCaptchaFetch,
  onNotify,
}: ResultsAnalyticsProps) {
  const [tab, setTab] = useState<ResultsTab>(results ? 'overview' : internalMarks ? 'internals' : 'overview');
  const [expandedSem, setExpandedSem] = useState<number | null>(
    results?.semesters[results.semesters.length - 1]?.semester ?? null
  );

  // Editable internal marks state
  const [draftRows, setDraftRows] = useState<InternalMarkRow[]>(internalMarks?.rows ?? []);
  const [draftSem, setDraftSem] = useState<number>(internalMarks?.semester ?? 3);
  const [savingInternals, setSavingInternals] = useState(false);

  // Interactive Target CGPA & Expected External Simulator
  const [targetCgpa, setTargetCgpa] = useState<number>(9.0);
  const [expectedExtMap, setExpectedExtMap] = useState<Record<string, number>>({});

  useEffect(() => {
    if (internalMarks?.rows) {
      setDraftRows(internalMarks.rows);
      setDraftSem(internalMarks.semester);
    }
  }, [internalMarks]);

  useEffect(() => {
    if (results?.semesters.length && expandedSem === null) {
      setExpandedSem(results.semesters[results.semesters.length - 1]?.semester ?? null);
    }
  }, [results, expandedSem]);

  // Compute totals/stats even if older cached payload didn't store them yet
  const stats = useMemo(() => {
    if (!results) return null;
    let totalMarks = 0;
    let maxMarks = 0;
    let totalCredits = 0;
    let totalPoints = 0;
    let earnedCredits = 0;
    let backlogCount = 0;
    const gradeDist: Record<string, number> = { O: 0, 'A+': 0, A: 0, 'B+': 0, B: 0, C: 0, P: 0, F: 0 };

    let intSum = 0;
    let intMax = 0;
    let extSum = 0;
    let extMax = 0;

    const allSubjects: Array<{
      semester: number;
      paperCode: string;
      paperTitle: string;
      credits: number | null;
      internal: number | null;
      external: number | null;
      total: number | null;
      grade: string | null;
      gp: number | null;
    }> = [];

    const semSeries = results.semesters.map((sem) => {
      let sMarks = 0;
      let sMax = 0;
      let sCredits = 0;
      let sPoints = 0;
      for (const sub of sem.subjects) {
        const tot = parseNum(sub.total);
        const iv = parseNum(sub.internal);
        const ev = parseNum(sub.external);
        if (tot !== null) {
          sMarks += tot;
          sMax += 100;
        }
        if (iv !== null && ev !== null && iv <= 40 && ev <= 60) {
          intSum += iv;
          intMax += 40;
          extSum += ev;
          extMax += 60;
        }
        if (sub.grade && sub.grade in gradeDist) {
          gradeDist[sub.grade] = (gradeDist[sub.grade] ?? 0) + 1;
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
          total: tot,
          grade: sub.grade,
          gp: sub.gradePoint,
        });
      }
      totalMarks += sMarks;
      maxMarks += sMax;
      totalCredits += sCredits;
      totalPoints += sPoints;
      const sgpa = sem.sgpa ?? (sCredits > 0 ? Math.round((sPoints / sCredits) * 100) / 100 : null);
      const cumCgpa = totalCredits > 0 ? Math.round((totalPoints / totalCredits) * 100) / 100 : null;
      return {
        semester: sem.semester,
        credits: sem.credits || sCredits,
        totalMarks: sem.totalMarks ?? sMarks,
        maxMarks: sem.maxMarks ?? sMax,
        percentage: sMax > 0 ? Math.round((sMarks / sMax) * 1000) / 10 : null,
        sgpa,
        cumulativeCgpa: sem.cumulativeCgpa ?? cumCgpa,
      };
    });

    const cgpa = results.overall.cgpa ?? (totalCredits > 0 ? Math.round((totalPoints / totalCredits) * 100) / 100 : null);
    const percentage = maxMarks > 0 ? Math.round((totalMarks / maxMarks) * 1000) / 10 : null;
    const division =
      results.overall.division ??
      (cgpa === null ? null : cgpa >= 7.5 ? 'First Division with Distinction' : cgpa >= 6.5 ? 'First Division' : 'Second Division');

    // Actionable insights
    const deltaSgpa =
      semSeries.length >= 2 && semSeries[semSeries.length - 1]?.sgpa != null && semSeries[semSeries.length - 2]?.sgpa != null
        ? Math.round(((semSeries[semSeries.length - 1]!.sgpa! - semSeries[semSeries.length - 2]!.sgpa!) * 100)) / 100
        : null;

    const scoredSubs = allSubjects.filter((s) => s.total !== null);
    const strongest = scoredSubs.slice().sort((a, b) => (b.total ?? 0) - (a.total ?? 0))[0] ?? null;
    const weakest = scoredSubs.slice().sort((a, b) => (a.total ?? 0) - (b.total ?? 0))[0] ?? null;

    const nearMisses = scoredSubs
      .map((s) => {
        const nextTier = GRADE_THRESHOLDS.slice().reverse().find((t) => t.min > (s.total ?? 0));
        if (!nextTier) return null;
        return {
          ...s,
          nextGrade: nextTier.grade,
          gap: Math.ceil(nextTier.min - (s.total ?? 0)),
          leverage: (s.credits ?? 1) / Math.max(1, totalCredits),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => a.gap - b.gap || b.leverage - a.leverage)
      .slice(0, 3);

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
      gradeDist: results.overall.gradeDistribution ?? gradeDist,
      semSeries,
      allSubjects,
      intAvgPct: intMax > 0 ? Math.round((intSum / intMax) * 1000) / 10 : null,
      extAvgPct: extMax > 0 ? Math.round((extSum / extMax) * 1000) / 10 : null,
      deltaSgpa,
      strongest,
      weakest,
      nearMisses,
    };
  }, [results]);

  // Simulator computations (active semester rows -> either saved/live internal marks or Sem 3 preset!)
  const simRows = draftRows.length > 0 ? draftRows : SEM3_PRESET;
  const simMetrics = useMemo(() => {
    const pastCredits = stats?.totalCredits ?? 0;
    const pastPoints = stats?.totalPoints ?? 0;
    let simCredits = 0;
    let simPoints = 0;
    let simIntSum = 0;
    let simIntMax = 0;
    let simTotSum = 0;
    let simMaxSum = 0;

    const evaluated = simRows.map((r) => {
      const maxExt = Math.max(1, r.maxTotal - r.maxInternal);
      const expExt = expectedExtMap[r.paperCode] ?? Math.min(maxExt, Math.round(maxExt * 0.8));
      const total = Math.min(r.maxTotal, r.internal + expExt);
      const { grade, gp } = marksToGrade(total);
      simCredits += r.credits;
      simPoints += r.credits * gp;
      simIntSum += r.internal;
      simIntMax += r.maxInternal;
      simTotSum += total;
      simMaxSum += r.maxTotal;
      return { ...r, maxExt, expExt, total, grade, gp };
    });

    const projSgpa = simCredits > 0 ? Math.round((simPoints / simCredits) * 100) / 100 : null;
    const projCgpa =
      pastCredits + simCredits > 0
        ? Math.round(((pastPoints + simPoints) / (pastCredits + simCredits)) * 100) / 100
        : projSgpa;
    const requiredSgpa =
      simCredits > 0
        ? Math.round((((targetCgpa * (pastCredits + simCredits)) - pastPoints) / simCredits) * 100) / 100
        : null;
    const maxPossibleCgpa =
      pastCredits + simCredits > 0
        ? Math.round(((pastPoints + simCredits * 10) / (pastCredits + simCredits)) * 100) / 100
        : 10;

    return {
      evaluated,
      simCredits,
      simIntSum,
      simIntMax,
      simTotSum,
      simMaxSum,
      projSgpa,
      projCgpa,
      requiredSgpa,
      maxPossibleCgpa,
    };
  }, [simRows, expectedExtMap, stats, targetCgpa]);

  const handleSaveInternals = async () => {
    setSavingInternals(true);
    const res = await saveInternalMarks(draftSem, draftRows);
    setSavingInternals(false);
    if (!res.ok || !res.internalMarks) {
      onNotify?.('Could not save internal marks.', 'error');
      return;
    }
    onInternalMarksSaved(res.internalMarks);
    onNotify?.('Internal marks saved for target calculations.', 'success');
  };

  const tabs: Array<{ id: ResultsTab; label: string }> = [
    { id: 'overview', label: 'Analytics' },
    { id: 'internals', label: 'Internal Marks' },
    { id: 'simulator', label: 'Target Simulator' },
    { id: 'marksheets', label: 'Marksheets' },
  ];

  // SVG Progression Chart geometry
  const chartW = 540;
  const chartH = 190;
  const padL = 36;
  const padR = 20;
  const padT = 20;
  const padB = 34;
  const innerW = chartW - padL - padR;
  const innerH = chartH - padT - padB;
  const yMin = 5;
  const yMax = 10;
  const toY = (val: number) => padT + innerH - ((Math.max(yMin, Math.min(yMax, val)) - yMin) / (yMax - yMin)) * innerH;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-semibold tracking-[-0.02em]">Results &amp; Analytics</h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
            {results
              ? `${results.student.name} · ${results.student.rollNumber}${results.student.batch ? ` · Batch ${results.student.batch}` : ''}`
              : 'Fetch your marksheet & live internal marks from GGSIPU ExamWeb, or simulate targets below.'}
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenCaptchaFetch}
          className="h-8 px-3.5 rounded-[7px] flex items-center gap-1.5 text-xs font-medium cursor-pointer shrink-0"
          style={{ backgroundColor: 'var(--t-accent)', color: '#11100e' }}
        >
          <RefreshCw size={12} strokeWidth={1.6} />
          <span>{results ? 'Refresh from ExamWeb' : 'Fetch from ExamWeb'}</span>
        </button>
      </div>

      {/* Segmented Tabs (zero dropdowns!) */}
      <div className="flex items-center gap-1 overflow-x-auto subtle-scroll p-1 rounded-[9px]" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className="relative h-8 px-3 rounded-[7px] text-xs font-medium whitespace-nowrap cursor-pointer transition-colors"
              style={{
                backgroundColor: active ? 'var(--t-active)' : 'transparent',
                color: active ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
              }}
            >
              {t.label}
              {t.id === 'internals' && internalMarks?.available && (
                <span className="inline-block ml-1.5 w-1.5 h-1.5 rounded-full align-middle" style={{ backgroundColor: 'var(--t-ok)' }} title="Open on ExamWeb" />
              )}
            </button>
          );
        })}
      </div>

      <AnimatePresence mode="wait">
        {/* TAB 1: ANALYTICS OVERVIEW */}
        {tab === 'overview' && (
          <motion.div
            key="overview"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={VIEW_TRANSITION}
            className="space-y-5"
          >
            {!stats ? (
              <div
                className="p-8 rounded-[12px] flex flex-col items-center justify-center text-center gap-3"
                style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
              >
                <Sparkles size={20} strokeWidth={1.5} style={{ color: 'var(--t-accent)' }} />
                <div className="text-sm font-medium">No ExamWeb marksheet cached yet</div>
                <p className="text-xs max-w-md" style={{ color: 'var(--t-ink-3)' }}>
                  Fetch your latest GGSIPU results (and live Internal Marks when open) to unlock progression charts, grade leverage insights, and exact totals.
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onOpenCaptchaFetch}
                    className="h-8 px-4 rounded-[7px] text-xs font-medium cursor-pointer"
                    style={{ backgroundColor: 'var(--t-accent)', color: '#11100e' }}
                  >
                    Fetch from ExamWeb
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('simulator')}
                    className="h-8 px-4 rounded-[7px] text-xs row-hover cursor-pointer"
                    style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-ink-1)' }}
                  >
                    Open Target Simulator
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* 4 Hero KPI Tiles */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="p-4 rounded-[12px] space-y-1" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid rgba(200,169,110,0.35)' }}>
                    <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>Cumulative CGPA</div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-[26px] font-semibold font-mono-num" style={{ color: 'var(--t-accent)' }}>
                        {stats.cgpa !== null ? stats.cgpa.toFixed(2) : '—'}
                      </span>
                      {stats.deltaSgpa !== null && (
                        <span className="text-[11px] font-mono-num flex items-center" style={{ color: stats.deltaSgpa >= 0 ? 'var(--t-ok)' : 'var(--t-danger)' }}>
                          {stats.deltaSgpa >= 0 ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
                          {Math.abs(stats.deltaSgpa).toFixed(2)}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] truncate" style={{ color: 'var(--t-ink-3)' }}>{stats.division ?? 'GGSIPU scale'}</div>
                  </div>

                  <div className="p-4 rounded-[12px] space-y-1" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
                    <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>Total Marks</div>
                    <div className="text-[22px] sm:text-[24px] font-semibold font-mono-num">
                      {stats.totalMarks.toLocaleString()}{' '}
                      <span className="text-[13px] font-normal" style={{ color: 'var(--t-ink-3)' }}>/ {stats.maxMarks.toLocaleString()}</span>
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>{stats.allSubjects.length} papers counted</div>
                  </div>

                  <div className="p-4 rounded-[12px] space-y-1" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
                    <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>Overall Percentage</div>
                    <div className="text-[26px] font-semibold font-mono-num">
                      {stats.percentage !== null ? `${stats.percentage}%` : '—'}
                    </div>
                    <div className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                      {stats.intAvgPct !== null ? `Int ${stats.intAvgPct}% · Ext ${stats.extAvgPct}%` : 'Aggregate ratio'}
                    </div>
                  </div>

                  <div className="p-4 rounded-[12px] space-y-1" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
                    <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>Credits Earned</div>
                    <div className="text-[26px] font-semibold font-mono-num">
                      {stats.earnedCredits}
                      <span className="text-[13px] font-normal" style={{ color: 'var(--t-ink-3)' }}> / {stats.totalCredits}</span>
                    </div>
                    <div className="text-[11px]" style={{ color: stats.backlogCount > 0 ? 'var(--t-danger)' : 'var(--t-ok)' }}>
                      {stats.backlogCount > 0 ? `${stats.backlogCount} backlog${stats.backlogCount === 1 ? '' : 's'}` : 'All clear · 0 backlogs'}
                    </div>
                  </div>
                </div>

                {/* Charts Row */}
                <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
                  {/* Chart 1: SGPA vs CGPA */}
                  <div className="lg:col-span-3 p-5 rounded-[12px] space-y-3" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-[13.5px] font-semibold">SGPA &amp; CGPA Progression</div>
                        <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>Brass bars = SGPA · Line = running CGPA</div>
                      </div>
                      <span className="text-[11px] font-mono-num" style={{ color: 'var(--t-accent)' }}>Target {targetCgpa.toFixed(1)}</span>
                    </div>
                    <div className="w-full overflow-x-auto subtle-scroll">
                      <svg viewBox={`0 0 ${chartW} ${chartH}`} className="w-full min-w-[320px] h-auto" role="img" aria-label="SGPA and CGPA progression chart">
                        {[5, 6, 7, 8, 9, 10].map((tick) => (
                          <g key={tick}>
                            <line
                              x1={padL}
                              x2={chartW - padR}
                              y1={toY(tick)}
                              y2={toY(tick)}
                              stroke="var(--t-line)"
                              strokeWidth={1}
                            />
                            <text x={padL - 8} y={toY(tick) + 4} textAnchor="end" fill="var(--t-ink-3)" fontSize={10} fontFamily="IBM Plex Mono, monospace">
                              {tick}
                            </text>
                          </g>
                        ))}
                        {/* Target line */}
                        <line
                          x1={padL}
                          x2={chartW - padR}
                          y1={toY(targetCgpa)}
                          y2={toY(targetCgpa)}
                          stroke="#c8a96e"
                          strokeOpacity={0.5}
                          strokeDasharray="4 4"
                        />
                        {stats.semSeries.map((sem, i) => {
                          const step = innerW / Math.max(1, stats.semSeries.length);
                          const cx = padL + step * i + step / 2;
                          const bw = Math.min(44, step * 0.44);
                          const sgpa = sem.sgpa ?? 0;
                          const y = toY(sgpa);
                          return (
                            <g key={sem.semester}>
                              <rect
                                x={cx - bw / 2}
                                y={y}
                                width={bw}
                                height={Math.max(2, padT + innerH - y)}
                                rx={4}
                                fill="rgba(200,169,110,0.28)"
                                stroke="rgba(200,169,110,0.75)"
                                strokeWidth={1}
                              />
                              <text x={cx} y={Math.max(12, y - 6)} textAnchor="middle" fill="var(--t-ink-1)" fontSize={11} fontFamily="IBM Plex Mono, monospace">
                                {sem.sgpa?.toFixed(2) ?? '—'}
                              </text>
                              <text x={cx} y={chartH - 12} textAnchor="middle" fill="var(--t-ink-3)" fontSize={10.5} fontFamily="IBM Plex Sans, sans-serif">
                                Sem {sem.semester}
                              </text>
                            </g>
                          );
                        })}
                        {stats.semSeries.length > 1 && (
                          <polyline
                            fill="none"
                            stroke="#f3f1ed"
                            strokeWidth={2}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            points={stats.semSeries
                              .map((sem, i) => {
                                const step = innerW / Math.max(1, stats.semSeries.length);
                                const cx = padL + step * i + step / 2;
                                return `${cx},${toY(sem.cumulativeCgpa ?? 0)}`;
                              })
                              .join(' ')}
                          />
                        )}
                        {stats.semSeries.map((sem, i) => {
                          const step = innerW / Math.max(1, stats.semSeries.length);
                          const cx = padL + step * i + step / 2;
                          return (
                            <circle
                              key={`dot-${sem.semester}`}
                              cx={cx}
                              cy={toY(sem.cumulativeCgpa ?? 0)}
                              r={3.5}
                              fill="#c8a96e"
                              stroke="#0f0e0d"
                              strokeWidth={1.5}
                            />
                          );
                        })}
                      </svg>
                    </div>
                  </div>

                  {/* Chart 2: Grade Distribution */}
                  <div className="lg:col-span-2 p-5 rounded-[12px] space-y-3" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
                    <div>
                      <div className="text-[13.5px] font-semibold">Grade Distribution</div>
                      <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>Across all declared papers</div>
                    </div>
                    <div className="space-y-2 pt-1">
                      {(() => {
                        const maxCount = Math.max(1, ...Object.values(stats.gradeDist));
                        return GRADE_ORDER.map((g) => {
                          const cnt = stats.gradeDist[g] ?? 0;
                          const pct = (cnt / maxCount) * 100;
                          const isTop = g === 'O' || g === 'A+';
                          const isFail = g === 'F';
                          return (
                            <div key={g} className="flex items-center gap-2.5 text-xs">
                              <span className="w-6 font-mono-num font-semibold" style={{ color: isFail ? 'var(--t-danger)' : isTop ? 'var(--t-accent)' : 'var(--t-ink-2)' }}>
                                {g}
                              </span>
                              <div className="flex-1 h-2.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--t-bg)' }}>
                                <div
                                  className="h-full rounded-full transition-all duration-300"
                                  style={{
                                    width: `${cnt > 0 ? Math.max(6, pct) : 0}%`,
                                    backgroundColor: isFail ? 'var(--t-danger)' : isTop ? 'var(--t-accent)' : 'var(--t-ink-3)',
                                  }}
                                />
                              </div>
                              <span className="w-5 text-right font-mono-num" style={{ color: 'var(--t-ink-3)' }}>{cnt}</span>
                            </div>
                          );
                        });
                      })()}
                    </div>
                  </div>
                </div>

                {/* Actionable Insights ("How Things Are Going") */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-5 rounded-[12px] space-y-3" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
                    <div className="text-[13.5px] font-semibold">Where You Stand</div>
                    <div className="space-y-2.5 text-xs leading-relaxed">
                      {stats.strongest && (
                        <div className="flex items-start justify-between gap-3">
                          <span style={{ color: 'var(--t-ink-3)' }}>Strongest paper</span>
                          <span className="text-right font-medium">
                            {stats.strongest.paperTitle}{' '}
                            <span className="font-mono-num" style={{ color: 'var(--t-accent)' }}>
                              ({stats.strongest.total}/100 · {stats.strongest.grade})
                            </span>
                          </span>
                        </div>
                      )}
                      {stats.weakest && (
                        <div className="flex items-start justify-between gap-3">
                          <span style={{ color: 'var(--t-ink-3)' }}>Biggest drag</span>
                          <span className="text-right font-medium">
                            {stats.weakest.paperTitle}{' '}
                            <span className="font-mono-num" style={{ color: 'var(--t-warn)' }}>
                              ({stats.weakest.total}/100 · {stats.weakest.grade})
                            </span>
                          </span>
                        </div>
                      )}
                      {stats.intAvgPct !== null && stats.extAvgPct !== null && (
                        <div className="pt-2 text-xs" style={{ borderTop: '1px solid var(--t-line)', color: 'var(--t-ink-2)' }}>
                          {stats.intAvgPct - stats.extAvgPct >= 12
                            ? `Internals average ${stats.intAvgPct}% vs externals ${stats.extAvgPct}%. Focusing on end-sem PYQs gives the fastest CGPA lift.`
                            : `Balanced split: ${stats.intAvgPct}% average in internals and ${stats.extAvgPct}% in externals.`}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="p-5 rounded-[12px] space-y-3" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
                    <div className="text-[13.5px] font-semibold">Closest Next Grade Gaps</div>
                    <div className="space-y-2 text-xs">
                      {stats.nearMisses.length === 0 ? (
                        <div style={{ color: 'var(--t-ink-3)' }}>Every scored subject already hit O (90+).</div>
                      ) : (
                        stats.nearMisses.map((nm) => (
                          <div
                            key={`${nm.semester}-${nm.paperCode}`}
                            className="flex items-center justify-between gap-2 py-1.5"
                            style={{ borderBottom: '1px solid var(--t-line)' }}
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium">{nm.paperTitle}</div>
                              <div className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                                {nm.paperCode} · {nm.total}/100 ({nm.grade})
                              </div>
                            </div>
                            <span className="font-mono-num shrink-0 px-2 py-0.5 rounded-[5px]" style={{ backgroundColor: 'rgba(200,169,110,0.12)', color: 'var(--t-accent)' }}>
                              +{nm.gap} → {nm.nextGrade}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>

                {/* Internal vs External Split Chart (Latest Semester) */}
                <div className="p-5 rounded-[12px] space-y-3" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[13.5px] font-semibold">Internal vs External Breakdown</div>
                      <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>
                        Brass = Internal (/40) · Stone = External (/60) · Hairline at 90 = O grade
                      </div>
                    </div>
                  </div>
                  <div className="space-y-2.5 pt-1">
                    {stats.allSubjects
                      .filter((s) => s.semester === (stats.semSeries[stats.semSeries.length - 1]?.semester ?? 1))
                      .map((sub) => {
                        const iv = sub.internal ?? 0;
                        const ev = sub.external ?? 0;
                        const tot = sub.total ?? iv + ev;
                        return (
                          <div key={sub.paperCode} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="truncate font-medium">{sub.paperTitle}</span>
                              <span className="font-mono-num shrink-0" style={{ color: 'var(--t-ink-2)' }}>
                                {sub.internal ?? '—'} + {sub.external ?? '—'} ={' '}
                                <span style={{ color: tot >= 90 ? 'var(--t-accent)' : 'var(--t-ink-1)', fontWeight: 600 }}>
                                  {tot}/100 ({sub.grade ?? '—'})
                                </span>
                              </span>
                            </div>
                            <div className="relative h-2.5 w-full rounded-full overflow-hidden flex" style={{ backgroundColor: 'var(--t-bg)' }}>
                              <div className="h-full" style={{ width: `${Math.min(100, iv)}%`, backgroundColor: '#c8a96e' }} />
                              <div className="h-full" style={{ width: `${Math.min(100 - iv, ev)}%`, backgroundColor: 'rgba(243,241,237,0.34)' }} />
                              <div className="absolute top-0 bottom-0 w-px" style={{ left: '90%', backgroundColor: 'rgba(200,169,110,0.8)' }} />
                              <div className="absolute top-0 bottom-0 w-px" style={{ left: '40%', backgroundColor: 'rgba(235,87,87,0.45)' }} />
                            </div>
                          </div>
                        );
                      })}
                  </div>
                </div>
              </>
            )}
          </motion.div>
        )}

        {/* TAB 2: INTERNAL MARKS (Live Window + Manual/Archived Editor) */}
        {tab === 'internals' && (
          <motion.div
            key="internals"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={VIEW_TRANSITION}
            className="space-y-4"
          >
            <div
              className="p-4 rounded-[10px] flex flex-wrap items-center justify-between gap-3 text-xs"
              style={{
                backgroundColor: 'var(--t-surface)',
                border: internalMarks?.available ? '1px solid rgba(82,196,140,0.45)' : '1px solid var(--t-line)',
              }}
            >
              <div className="space-y-0.5">
                <div className="font-medium flex items-center gap-2">
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: internalMarks?.available ? 'var(--t-ok)' : 'var(--t-warn)' }}
                  />
                  <span>
                    {internalMarks?.available
                      ? 'Internal Marks button is live on ExamWeb'
                      : 'Internal Marks window closed (or not fetched yet)'}
                  </span>
                </div>
                <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>
                  {internalMarks
                    ? `${internalMarks.windowLabel} · Updated ${formatRelativeTime(internalMarks.updatedAt)}`
                    : 'GGSIPU opens the Internal Marks button roughly a month before final results. You can also load Sem 3 subjects below to track scores & see exact external marks needed.'}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {draftRows.length === 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftSem(3);
                      setDraftRows(SEM3_PRESET);
                    }}
                    className="h-8 px-3 rounded-[7px] text-xs row-hover cursor-pointer"
                    style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-ink-1)' }}
                  >
                    Pre-fill Sem 3
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenCaptchaFetch}
                  className="h-8 px-3 rounded-[7px] text-xs font-medium cursor-pointer"
                  style={{ backgroundColor: 'var(--t-accent)', color: '#11100e' }}
                >
                  Check ExamWeb
                </button>
              </div>
            </div>

            {results?.internalMarksDebug && (
              <details
                className="rounded-[10px] px-4 py-2.5 text-[11px] font-mono-num"
                style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)', color: 'var(--t-ink-3)' }}
              >
                <summary className="cursor-pointer select-none" style={{ color: 'var(--t-ink-2)' }}>
                  ExamWeb link scan ({results.internalMarksDebug.matchedUrl ? `matched ${results.internalMarksDebug.matchedUrl}` : `${results.internalMarksDebug.links.length} links scanned`})
                </summary>
                <pre className="mt-2 whitespace-pre-wrap break-all text-[10.5px] leading-relaxed">
                  {JSON.stringify(results.internalMarksDebug, null, 2)}
                </pre>
              </details>
            )}

            {draftRows.length > 0 && (
              <>
                <div className="rounded-[12px] overflow-x-auto subtle-scroll" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
                  <table className="w-full text-left text-xs min-w-[660px]">
                    <thead>
                      <tr style={{ color: 'var(--t-ink-3)', borderBottom: '1px solid var(--t-line)' }}>
                        <th className="py-2.5 px-4 font-medium">Subject</th>
                        <th className="py-2.5 px-2 font-medium text-right">Cr</th>
                        <th className="py-2.5 px-2 font-medium text-right">Internal / 40</th>
                        <th className="py-2.5 px-2 font-medium text-right">For O (90)</th>
                        <th className="py-2.5 px-2 font-medium text-right">For A+ (75)</th>
                        <th className="py-2.5 px-2 font-medium text-right">For A (65)</th>
                        <th className="py-2.5 px-3 font-medium text-right">Pass (40)</th>
                        <th className="py-2.5 px-2 w-8" />
                      </tr>
                    </thead>
                    <tbody className="divide-y" style={{ borderColor: 'var(--t-line)' }}>
                      {draftRows.map((row, idx) => {
                        const maxExt = Math.max(1, row.maxTotal - row.maxInternal);
                        const needO = extNeededLabel(row.internal, 90, maxExt);
                        const needAp = extNeededLabel(row.internal, 75, maxExt);
                        const needA = extNeededLabel(row.internal, 65, maxExt);
                        const needP = extNeededLabel(row.internal, 40, maxExt);
                        const toneColor = (t: string) =>
                          t === 'impossible' ? 'var(--t-danger)' : t === 'hard' ? 'var(--t-warn)' : t === 'easy' ? 'var(--t-ok)' : 'var(--t-ink-1)';
                        return (
                          <tr key={`${row.paperCode}-${idx}`}>
                            <td className="py-2.5 px-4">
                              <input
                                value={row.paperTitle}
                                onChange={(e) =>
                                  setDraftRows((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, paperTitle: e.target.value } : r))
                                  )
                                }
                                className="bg-transparent font-medium w-full outline-none"
                              />
                              <div className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>{row.paperCode}</div>
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono-num">{row.credits}</td>
                            <td className="py-2.5 px-2 text-right">
                              <input
                                type="number"
                                min={0}
                                max={row.maxInternal}
                                value={row.internal}
                                onChange={(e) => {
                                  const v = Math.max(0, Math.min(row.maxInternal, Number(e.target.value) || 0));
                                  setDraftRows((prev) => prev.map((r, i) => (i === idx ? { ...r, internal: v } : r)));
                                }}
                                className="w-16 h-7 px-2 rounded-[5px] text-right font-mono-num bg-transparent outline-none"
                                style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-accent)' }}
                              />
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono-num" style={{ color: toneColor(needO.tone) }}>{needO.text}</td>
                            <td className="py-2.5 px-2 text-right font-mono-num" style={{ color: toneColor(needAp.tone) }}>{needAp.text}</td>
                            <td className="py-2.5 px-2 text-right font-mono-num" style={{ color: toneColor(needA.tone) }}>{needA.text}</td>
                            <td className="py-2.5 px-3 text-right font-mono-num" style={{ color: toneColor(needP.tone) }}>{needP.text}</td>
                            <td className="py-2.5 px-2">
                              <button
                                type="button"
                                onClick={() => setDraftRows((prev) => prev.filter((_, i) => i !== idx))}
                                className="p-1 rounded row-hover cursor-pointer"
                                style={{ color: 'var(--t-ink-3)' }}
                                aria-label="Remove row"
                              >
                                <Trash2 size={12} strokeWidth={1.5} />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 text-xs font-mono-num">
                    <span style={{ color: 'var(--t-ink-2)' }}>
                      Total internal:{' '}
                      <strong style={{ color: 'var(--t-accent)' }}>
                        {simMetrics.simIntSum} / {simMetrics.simIntMax}
                      </strong>{' '}
                      ({simMetrics.simIntMax > 0 ? ((simMetrics.simIntSum / simMetrics.simIntMax) * 100).toFixed(1) : 0}%)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setDraftRows((prev) => [
                          ...prev,
                          { paperCode: `SUB-${prev.length + 1}`, paperTitle: 'New Subject', credits: 4, semester: draftSem, internal: 32, maxInternal: 40, maxTotal: 100, source: 'manual' },
                        ])
                      }
                      className="h-7 px-2.5 rounded-[6px] flex items-center gap-1 row-hover cursor-pointer"
                      style={{ border: '1px solid var(--t-line)', color: 'var(--t-ink-2)' }}
                    >
                      <Plus size={12} />
                      <span>Add row</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={savingInternals}
                    onClick={() => void handleSaveInternals()}
                    className="h-8 px-4 rounded-[7px] flex items-center gap-1.5 text-xs font-medium cursor-pointer disabled:opacity-50"
                    style={{ backgroundColor: 'var(--t-accent)', color: '#11100e' }}
                  >
                    <Save size={12} strokeWidth={1.75} />
                    <span>{savingInternals ? 'Saving…' : 'Save internal marks'}</span>
                  </button>
                </div>
              </>
            )}
          </motion.div>
        )}

        {/* TAB 3: TARGET CGPA & O-GRADE SIMULATOR */}
        {tab === 'simulator' && (
          <motion.div
            key="simulator"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={VIEW_TRANSITION}
            className="space-y-5"
          >
            <div className="p-5 rounded-[12px] space-y-4" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid rgba(200,169,110,0.35)' }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[14px] font-semibold">
                  <Target size={15} strokeWidth={1.6} style={{ color: 'var(--t-accent)' }} />
                  <span>Target CGPA Planner</span>
                </div>
                <span className="text-[22px] font-semibold font-mono-num" style={{ color: 'var(--t-accent)' }}>
                  {targetCgpa.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={6}
                max={10}
                step={0.05}
                value={targetCgpa}
                onChange={(e) => setTargetCgpa(Number(e.target.value))}
                className="w-full accent-[#c8a96e] cursor-pointer"
                aria-label="Target CGPA"
              />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded-[8px]" style={{ backgroundColor: 'var(--t-bg)', border: '1px solid var(--t-line)' }}>
                  <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>Required SGPA ({simMetrics.simCredits} cr)</div>
                  <div
                    className="text-[18px] font-semibold font-mono-num mt-0.5"
                    style={{
                      color:
                        simMetrics.requiredSgpa !== null && simMetrics.requiredSgpa > 10
                          ? 'var(--t-danger)'
                          : simMetrics.requiredSgpa !== null && simMetrics.requiredSgpa <= (stats?.cgpa ?? 10)
                            ? 'var(--t-ok)'
                            : 'var(--t-accent)',
                    }}
                  >
                    {simMetrics.requiredSgpa === null
                      ? '—'
                      : simMetrics.requiredSgpa > 10
                        ? `${simMetrics.requiredSgpa.toFixed(2)} (Max ${simMetrics.maxPossibleCgpa.toFixed(2)})`
                        : simMetrics.requiredSgpa <= 0
                          ? 'Already hit'
                          : simMetrics.requiredSgpa.toFixed(2)}
                  </div>
                </div>
                <div className="p-3 rounded-[8px]" style={{ backgroundColor: 'var(--t-bg)', border: '1px solid var(--t-line)' }}>
                  <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>Simulated SGPA / CGPA</div>
                  <div className="text-[18px] font-semibold font-mono-num mt-0.5">
                    {simMetrics.projSgpa?.toFixed(2) ?? '—'}{' '}
                    <span className="text-xs font-normal" style={{ color: 'var(--t-ink-3)' }}>
                      → {simMetrics.projCgpa?.toFixed(2) ?? '—'}
                    </span>
                  </div>
                </div>
                <div className="p-3 rounded-[8px]" style={{ backgroundColor: 'var(--t-bg)', border: '1px solid var(--t-line)' }}>
                  <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>Projected Total Marks</div>
                  <div className="text-[18px] font-semibold font-mono-num mt-0.5">
                    {simMetrics.simTotSum}{' '}
                    <span className="text-xs font-normal" style={{ color: 'var(--t-ink-3)' }}>/ {simMetrics.simMaxSum}</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-[12px] overflow-hidden divide-y" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
              {simMetrics.evaluated.map((row) => {
                const needO = Math.max(0, Math.ceil(90 - row.internal));
                return (
                  <div key={row.paperCode} className="p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-[13.5px] font-medium truncate">{row.paperTitle}</div>
                      <div className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                        {row.paperCode} · {row.credits} cr · Int {row.internal}/{row.maxInternal} ·{' '}
                        {needO <= row.maxExt ? `Need ${needO}/${row.maxExt} ext for O` : 'O unreachable'}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <input
                        type="range"
                        min={0}
                        max={row.maxExt}
                        value={row.expExt}
                        onChange={(e) =>
                          setExpectedExtMap((prev) => ({
                            ...prev,
                            [row.paperCode]: Number(e.target.value),
                          }))
                        }
                        className="w-28 sm:w-32 accent-[#c8a96e] cursor-pointer"
                        aria-label={`Expected external marks for ${row.paperTitle}`}
                      />
                      <span className="w-16 text-right text-xs font-mono-num">
                        {row.expExt}/{row.maxExt}
                      </span>
                      <span
                        className="w-16 text-right text-xs font-mono-num font-semibold"
                        style={{ color: row.grade === 'O' ? 'var(--t-accent)' : row.grade === 'F' ? 'var(--t-danger)' : 'var(--t-ink-1)' }}
                      >
                        {row.total} ({row.grade})
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </motion.div>
        )}

        {/* TAB 4: OFFICIAL MARKSHEETS */}
        {tab === 'marksheets' && (
          <motion.div
            key="marksheets"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={VIEW_TRANSITION}
            className="space-y-3"
          >
            {!stats ? (
              <div className="p-8 rounded-[12px] text-center text-xs" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)', color: 'var(--t-ink-3)' }}>
                Click &ldquo;Fetch from ExamWeb&rdquo; above to download and cache your official semester grade sheets.
              </div>
            ) : (
              results!.semesters.map((sem) => {
                const open = expandedSem === sem.semester;
                const semMeta = stats.semSeries.find((s) => s.semester === sem.semester);
                return (
                  <div
                    key={sem.semester}
                    className="rounded-[12px] overflow-hidden"
                    style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedSem(open ? null : sem.semester)}
                      className="w-full px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 row-hover cursor-pointer"
                    >
                      <span className="text-[14px] font-semibold">Semester {sem.semester}</span>
                      <span className="text-xs font-mono-num flex items-center gap-3" style={{ color: 'var(--t-ink-2)' }}>
                        <span>{semMeta?.totalMarks ?? 0}/{semMeta?.maxMarks ?? 0}</span>
                        <span>{sem.credits} cr</span>
                        <span style={{ color: 'var(--t-accent)' }}>SGPA {sem.sgpa?.toFixed(2) ?? '—'}</span>
                        <ChevronRight size={14} className={open ? 'rotate-90 transition-transform' : 'transition-transform'} />
                      </span>
                    </button>
                    {open && (
                      <div className="overflow-x-auto subtle-scroll" style={{ borderTop: '1px solid var(--t-line)' }}>
                        <table className="w-full text-left text-xs min-w-[560px]">
                          <thead>
                            <tr style={{ color: 'var(--t-ink-3)', borderBottom: '1px solid var(--t-line)' }}>
                              <th className="py-2 px-4 font-medium">Paper</th>
                              <th className="py-2 px-2 font-medium text-right">Int</th>
                              <th className="py-2 px-2 font-medium text-right">Ext</th>
                              <th className="py-2 px-2 font-medium text-right">Total / 100</th>
                              <th className="py-2 px-2 font-medium text-right">GP</th>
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
                                <td className="py-2.5 px-2 text-right font-mono-num">{sub.gradePoint ?? '—'}</td>
                                <td className="py-2.5 px-4 text-right font-mono-num font-semibold" style={{ color: sub.passed === false ? 'var(--t-danger)' : sub.grade === 'O' ? 'var(--t-accent)' : 'var(--t-ink-1)' }}>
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
              })
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default ResultsAnalytics;
