import { useEffect, useMemo, useRef, useState } from 'react';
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
import { Select } from './Select.tsx';

interface ResultsAnalyticsProps {
  results: ExamResultsData | null;
  internalMarks: InternalMarksData | null;
  onInternalMarksSaved: (data: InternalMarksData) => void;
  onOpenCaptchaFetch: () => void;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error' | 'warn') => void;
}

const GRADE_ORDER = ['O', 'A+', 'A', 'B+', 'B', 'C', 'P', 'F'] as const;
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

function parseNum(raw: string | number | null | undefined): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw ?? '').trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  return null;
}

function getGradeMeta(grade: string) {
  return GRADE_THRESHOLDS.find((t) => t.grade === grade) ?? GRADE_THRESHOLDS[0]!;
}

export function ResultsAnalytics({
  results,
  internalMarks,
  onInternalMarksSaved,
  onOpenCaptchaFetch,
  onNotify,
}: ResultsAnalyticsProps) {
  // Pending (internals-only) semester rows merged right into Marksheets!
  const [draftRows, setDraftRows] = useState<InternalMarkRow[]>(internalMarks?.rows ?? []);
  const [draftSem, setDraftSem] = useState<number>(internalMarks?.semester ?? 3);
  const [editingInternals, setEditingInternals] = useState(false);
  const [savingInternals, setSavingInternals] = useState(false);
  const [targetGrades, setTargetGrades] = useState<Record<string, string>>({});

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

    const deltaSgpa =
      semSeries.length >= 2 && semSeries[semSeries.length - 1]?.sgpa != null && semSeries[semSeries.length - 2]?.sgpa != null
        ? Math.round((semSeries[semSeries.length - 1]!.sgpa! - semSeries[semSeries.length - 2]!.sgpa!) * 100) / 100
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
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => a.gap - b.gap)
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

  // Projected totals for the internals-only semester based on selected target grades in the Grade column dropdown!
  const pendingSummary = useMemo(() => {
    if (!showPendingSemester) return null;
    let credits = 0;
    let targetPoints = 0;
    let intSum = 0;
    let intMax = 0;
    for (const r of draftRows) {
      const selectedGrade = targetGrades[r.paperCode] ?? 'O';
      const meta = getGradeMeta(selectedGrade);
      credits += r.credits;
      targetPoints += r.credits * meta.gp;
      intSum += r.internal;
      intMax += r.maxInternal;
    }
    const targetSgpa = credits > 0 ? Math.round((targetPoints / credits) * 100) / 100 : null;
    const pastCredits = stats?.totalCredits ?? 0;
    const pastPoints = stats?.totalPoints ?? 0;
    const projectedCgpa =
      pastCredits + credits > 0
        ? Math.round(((pastPoints + targetPoints) / (pastCredits + credits)) * 100) / 100
        : targetSgpa;
    return { credits, intSum, intMax, targetSgpa, projectedCgpa };
  }, [showPendingSemester, draftRows, targetGrades, stats]);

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
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-semibold tracking-[-0.02em]">Results</h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
            {results
              ? `${results.student.name} · ${results.student.rollNumber}${results.student.batch ? ` · Batch ${results.student.batch}` : ''}`
              : 'Fetch your marksheets and current internal marks from GGSIPU ExamWeb.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!showPendingSemester && !declaredSemNums.has(3) && (
            <button
              type="button"
              onClick={() => {
                setDraftSem(3);
                setDraftRows(SEM3_PRESET);
                setEditingInternals(true);
                setExpandedSem(3);
              }}
              className="h-8 px-3 rounded-[7px] text-xs row-hover cursor-pointer"
              style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-ink-2)' }}
            >
              Add Sem 3 internals
            </button>
          )}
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
      </div>

      {/* SECTION 1: MARKSHEETS (Declared Semesters + In-Progress Internals-Only Semester) */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[13px] font-medium" style={{ color: 'var(--t-ink-2)' }}>
            Marksheets
          </h3>
          {stats && (
            <span className="text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
              Total: <strong style={{ color: 'var(--t-ink-1)' }}>{stats.totalMarks.toLocaleString()} / {stats.maxMarks.toLocaleString()}</strong>
              {stats.percentage !== null ? ` (${stats.percentage}%)` : ''} · CGPA{' '}
              <strong style={{ color: 'var(--t-accent)' }}>{stats.cgpa?.toFixed(2) ?? '—'}</strong>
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
              className="h-8 px-4 rounded-[7px] text-xs font-medium cursor-pointer"
              style={{ backgroundColor: 'var(--t-accent)', color: '#11100e' }}
            >
              Fetch from ExamWeb
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Declared Semesters (Sem 1, Sem 2, ...) */}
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
                              <td
                                className="py-2.5 px-4 text-right font-mono-num font-semibold"
                                style={{
                                  color: sub.passed === false ? 'var(--t-danger)' : sub.grade === 'O' ? 'var(--t-accent)' : 'var(--t-ink-1)',
                                }}
                              >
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

            {/* Internals-Only Semester (e.g. Semester 3) — External not out yet + Grade Dropdown! */}
            {showPendingSemester && pendingSummary && (
              <div
                className="rounded-[12px]"
                style={{ backgroundColor: 'var(--t-surface)', border: '1px solid rgba(200,169,110,0.4)' }}
              >
                <div className="w-full px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setExpandedSem(expandedSem === draftSem ? null : draftSem)}
                    className="flex flex-wrap items-center gap-2.5 text-left cursor-pointer"
                  >
                    <span className="text-[14px] font-semibold">Semester {draftSem}</span>
                    <span
                      className="text-[10.5px] px-2 py-0.5 rounded-full font-medium"
                      style={{ backgroundColor: 'rgba(200,169,110,0.14)', color: 'var(--t-accent)' }}
                    >
                      External marks not out yet
                    </span>
                  </button>
                  <div className="flex items-center gap-3 text-xs font-mono-num">
                    <span style={{ color: 'var(--t-ink-2)' }}>
                      Int {pendingSummary.intSum}/{pendingSummary.intMax}
                    </span>
                    <span style={{ color: 'var(--t-accent)' }}>
                      Target SGPA {pendingSummary.targetSgpa?.toFixed(2) ?? '—'}
                      {pendingSummary.projectedCgpa !== null ? ` → CGPA ${pendingSummary.projectedCgpa.toFixed(2)}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => setEditingInternals((e) => !e)}
                      className="h-7 px-2 rounded-[6px] flex items-center gap-1 row-hover cursor-pointer"
                      style={{ color: editingInternals ? 'var(--t-accent)' : 'var(--t-ink-3)' }}
                      title="Edit internal marks"
                    >
                      <Pencil size={12} strokeWidth={1.5} />
                      <span className="hidden sm:inline">{editingInternals ? 'Done' : 'Edit'}</span>
                    </button>
                  </div>
                </div>

                {expandedSem === draftSem && (
                  <div style={{ borderTop: '1px solid var(--t-line)' }}>
                    <div className="overflow-x-auto subtle-scroll">
                      <table className="w-full text-left text-xs min-w-[600px]">
                        <thead>
                          <tr style={{ color: 'var(--t-ink-3)', borderBottom: '1px solid var(--t-line)' }}>
                            <th className="py-2 px-4 font-medium">Paper</th>
                            <th className="py-2 px-2 font-medium text-right">Int / 40</th>
                            <th className="py-2 px-3 font-medium text-right">Ext needed (/60)</th>
                            <th className="py-2 px-4 font-medium text-right">Target Grade</th>
                            {editingInternals && <th className="py-2 px-2 w-8" />}
                          </tr>
                        </thead>
                        <tbody className="divide-y" style={{ borderColor: 'var(--t-line)' }}>
                          {draftRows.map((row, idx) => {
                            const maxExt = Math.max(1, row.maxTotal - row.maxInternal);
                            const chosenGrade = targetGrades[row.paperCode] ?? 'O';
                            const meta = getGradeMeta(chosenGrade);
                            const neededExt = Math.ceil(meta.min - row.internal);
                            const unreachable = neededExt > maxExt;
                            const locked = neededExt <= 0;

                            return (
                              <tr key={`${row.paperCode}-${idx}`}>
                                <td className="py-2.5 px-4">
                                  {editingInternals ? (
                                    <input
                                      value={row.paperTitle}
                                      onChange={(e) =>
                                        setDraftRows((prev) =>
                                          prev.map((r, i) => (i === idx ? { ...r, paperTitle: e.target.value } : r))
                                        )
                                      }
                                      className="bg-transparent font-medium w-full outline-none"
                                    />
                                  ) : (
                                    <div className="font-medium">{row.paperTitle}</div>
                                  )}
                                  <div className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                                    {row.paperCode} · {row.credits} cr
                                  </div>
                                </td>
                                <td className="py-2.5 px-2 text-right font-mono-num">
                                  {editingInternals ? (
                                    <input
                                      type="number"
                                      min={0}
                                      max={row.maxInternal}
                                      value={row.internal}
                                      onChange={(e) => {
                                        const v = Math.max(0, Math.min(row.maxInternal, Number(e.target.value) || 0));
                                        setDraftRows((prev) =>
                                          prev.map((r, i) => (i === idx ? { ...r, internal: v } : r))
                                        );
                                      }}
                                      className="w-16 h-7 px-2 rounded-[5px] text-right font-mono-num bg-transparent outline-none"
                                      style={{ border: '1px solid var(--t-line-strong)', color: 'var(--t-accent)' }}
                                    />
                                  ) : (
                                    <span style={{ color: 'var(--t-accent)', fontWeight: 600 }}>{row.internal}</span>
                                  )}
                                </td>
                                <td
                                  className="py-2.5 px-3 text-right font-mono-num font-medium"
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
                                      ? `Need ${neededExt}/${maxExt} (unreachable)`
                                      : `Need ${neededExt}/${maxExt}`}
                                </td>
                                <td className="py-2 px-4 text-right">
                                  <div className="inline-block w-[108px]">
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
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {editingInternals && (
                      <div
                        className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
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
                          className="h-7 px-2.5 rounded-[6px] flex items-center gap-1 row-hover cursor-pointer"
                          style={{ border: '1px solid var(--t-line)', color: 'var(--t-ink-2)' }}
                        >
                          <Plus size={12} />
                          <span>Add subject</span>
                        </button>
                        <button
                          type="button"
                          disabled={savingInternals}
                          onClick={() => void handleSaveInternals()}
                          className="h-7 px-3.5 rounded-[6px] flex items-center gap-1.5 font-medium cursor-pointer disabled:opacity-50"
                          style={{ backgroundColor: 'var(--t-accent)', color: '#11100e' }}
                        >
                          <Save size={12} strokeWidth={1.75} />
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

      {/* SECTION 2: ANALYTICS (Directly Below Marksheets!) */}
      {stats && (
        <section className="space-y-4 pt-2" style={{ borderTop: '1px solid var(--t-line)' }}>
          <h3 className="text-[13px] font-medium pt-2" style={{ color: 'var(--t-ink-2)' }}>
            Analytics
          </h3>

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
              <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>{stats.allSubjects.length} declared papers</div>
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
            <div className="lg:col-span-3 p-5 rounded-[12px] space-y-3" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
              <div>
                <div className="text-[13.5px] font-semibold">SGPA &amp; CGPA Progression</div>
                <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>Brass bars = SGPA · Line = running CGPA</div>
              </div>
              <div className="w-full overflow-x-auto subtle-scroll">
                <svg viewBox={`0 0 ${chartW} ${chartH}`} className="w-full min-w-[320px] h-auto" role="img" aria-label="SGPA and CGPA progression chart">
                  {[5, 6, 7, 8, 9, 10].map((tick) => (
                    <g key={tick}>
                      <line x1={padL} x2={chartW - padR} y1={toY(tick)} y2={toY(tick)} stroke="var(--t-line)" strokeWidth={1} />
                      <text x={padL - 8} y={toY(tick) + 4} textAnchor="end" fill="var(--t-ink-3)" fontSize={10} fontFamily="IBM Plex Mono, monospace">
                        {tick}
                      </text>
                    </g>
                  ))}
                  {stats.semSeries.map((sem, i) => {
                    const step = innerW / Math.max(1, stats.semSeries.length);
                    const cx = padL + step * i + step / 2;
                    const bw = Math.min(44, step * 0.44);
                    const y = toY(sem.sgpa ?? 0);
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
                          return `${padL + step * i + step / 2},${toY(sem.cumulativeCgpa ?? 0)}`;
                        })
                        .join(' ')}
                    />
                  )}
                  {stats.semSeries.map((sem, i) => {
                    const step = innerW / Math.max(1, stats.semSeries.length);
                    return (
                      <circle
                        key={`dot-${sem.semester}`}
                        cx={padL + step * i + step / 2}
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

          {/* Insights Row */}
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
                      ? `Internals average ${stats.intAvgPct}% vs externals ${stats.extAvgPct}%. Practicing end-sem PYQs gives the fastest CGPA lift.`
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

          {/* Internal vs External Split (Latest Declared Semester) */}
          <div className="p-5 rounded-[12px] space-y-3" style={{ backgroundColor: 'var(--t-surface)', border: '1px solid var(--t-line)' }}>
            <div>
              <div className="text-[13.5px] font-semibold">Internal vs External Breakdown</div>
              <div className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>
                Brass = Internal (/40) · Stone = External (/60) · Hairline at 90 = O grade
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
        </section>
      )}
    </div>
  );
}

export default ResultsAnalytics;
