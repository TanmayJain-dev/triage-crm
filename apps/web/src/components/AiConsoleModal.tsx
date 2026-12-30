import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, ChevronRight, ShieldAlert, Terminal, X } from 'lucide-react';
import { ProposalPlanSchema } from '@triage/shared';
import type { ProposalPlan } from '@triage/shared';
import { apiExecuteProposal, apiPreviewAi, apiProposeAi } from '../lib/api.ts';

export interface AiConsoleModalProps {
  open: boolean;
  mode: 'live' | 'demo' | 'offline';
  initialText: string;
  onClose: () => void;
  onCommitLocalPlan: (plan: ProposalPlan, proposalId: string | null) => Promise<void>;
}

const DEFAULT_SAMPLE_NOTICE =
  'MAIT CSE-A Notice: Discrete Math mid-term syllabus updated — Unit 3 graphs moved to quiz on 2027-01-06, submit assignment PDF before 2027-01-04 11:59 PM.';

export function AiConsoleModal({
  open,
  mode,
  initialText,
  onClose,
  onCommitLocalPlan,
}: AiConsoleModalProps) {
  const prefersReducedMotion = useReducedMotion();
  const [rawText, setRawText] = useState(initialText || DEFAULT_SAMPLE_NOTICE);
  const [userPrompt, setUserPrompt] = useState('Extract deadlines, timeline milestone, and companion note.');
  const [stage, setStage] = useState<'preview' | 'proposed' | 'executing'>('preview');
  const [outboundPreview, setOutboundPreview] = useState('');
  const [previewHash, setPreviewHash] = useState('');
  const [providerLabel, setProviderLabel] = useState('local-preview');
  const [confirmedPublic, setConfirmedPublic] = useState(false);
  const [proposalId, setProposalId] = useState<string | null>(null);
  const [plan, setPlan] = useState<ProposalPlan | null>(null);
  const [completedSteps, setCompletedSteps] = useState<number>(0);
  const [execError, setExecError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setRawText(initialText || DEFAULT_SAMPLE_NOTICE);
    setStage('preview');
    setConfirmedPublic(false);
    setPreviewHash('');
    setPlan(null);
    setProposalId(null);
    setCompletedSteps(0);
    setExecError(null);
    setBusy(false);
  }, [open, initialText]);

  useEffect(() => {
    if (!open || !rawText.trim()) return;
    setConfirmedPublic(false);
    setPreviewHash('');
    setExecError(null);
    let active = true;
    void apiPreviewAi(rawText, userPrompt, mode).then((res) => {
      if (!active) return;
      setOutboundPreview(res.outboundPreview);
      setPreviewHash(res.previewHash);
      setProviderLabel(res.externalProvider);
      if (res.error && mode === 'live') {
        setExecError(res.error);
      }
    });
    return () => {
      active = false;
    };
  }, [open, mode, rawText, userPrompt]);

  const handleGenerateProposal = async () => {
    if (!confirmedPublic || !previewHash) return;
    setExecError(null);
    setBusy(true);

    try {
      if (mode === 'live') {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setExecError('Offline — AI triage needs an internet connection. Reconnect and try again.');
          return;
        }
        // FAIL CLOSED in live mode: never silently swap in hardcoded demo data!
        const res = await apiProposeAi(rawText, userPrompt, previewHash);
        if (!res.ok || !res.data) {
          setExecError(res.error ?? `Server rejected proposal (HTTP ${res.status}).`);
          return;
        }
        setProposalId(res.data.proposalId);
        setPlan(res.data.plan);
        setProviderLabel(res.data.model);
        setStage('proposed');
        return;
      }

      if (mode === 'offline') {
        setExecError('You are offline. Reconnect to generate an AI proposal.');
        return;
      }

      // Demo mode only
      const fallbackPlan = ProposalPlanSchema.parse({
        summary: 'Parsed notice into a deadline item, queued calendar event, and companion note.',
        confidence: 0.94,
        operations: [
          {
            tool: 'create_item',
            bucket: 'academic',
            kind: 'deadline',
            title: 'DM Unit 3 assignment PDF',
            bodyMd: rawText.trim(),
            subjectCode: 'CIC-209',
            dueAt: '2027-01-04T23:59:00+05:30',
            isMilestone: true,
            priority: 3,
            tags: ['mait', 'ai-proposed'],
            reason: 'Assignment submission deadline extracted from circular',
          },
          {
            tool: 'queue_gcal_event',
            title: 'DM Unit 3 quiz',
            startAt: '2027-01-06T09:30:00+05:30',
            endAt: '2027-01-06T10:30:00+05:30',
            description: 'Unit 3 graph theory quiz — Room 402 (Block 4)',
            attendees: [],
            reason: 'Quiz slot moved per updated syllabus notice',
          },
          {
            tool: 'create_note',
            title: 'DM Unit 3 syllabus diff',
            folder: 'Academics',
            bodyMd: rawText.trim(),
            reason: 'Save sanitized circular text for export',
          },
        ],
      });
      setPlan(fallbackPlan);
      setStage('proposed');
    } finally {
      setBusy(false);
    }
  };

  const handleApprovePlan = async () => {
    if (!plan) return;
    setExecError(null);
    setStage('executing');
    for (let i = 1; i <= plan.operations.length; i++) {
      await new Promise((r) => setTimeout(r, prefersReducedMotion ? 0 : 100));
      setCompletedSteps(i);
    }
    if (proposalId) {
      const execRes = await apiExecuteProposal(proposalId);
      if (!execRes.ok) {
        setExecError(`Server could not execute this plan (HTTP ${execRes.status}).`);
        setStage('proposed');
        return;
      }
      await onCommitLocalPlan(plan, proposalId);
      onClose();
      return;
    }
    await onCommitLocalPlan(plan, null);
    onClose();
  };

  const hasOnlyClarification =
    Boolean(plan) && plan!.operations.every((op) => op.tool === 'ask_clarification');

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12 }}
          className="fixed inset-0 z-[1500] flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--t-overlay)' }}
          onClick={onClose}
        >
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.985, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.985, y: 4 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[600px] rounded-[12px] overflow-hidden"
            style={{
              backgroundColor: 'var(--t-elevated)',
              border: '1px solid var(--t-line-strong)',
              boxShadow: 'var(--t-shadow-modal)',
            }}
          >
            <div
              className="px-5 py-3 flex items-center justify-between"
              style={{ borderBottom: '1px solid var(--t-line)' }}
            >
              <div className="flex items-center gap-2 text-[13px] font-medium">
                <Terminal size={14} strokeWidth={1.5} style={{ color: 'var(--t-ink-2)' }} />
                <span>AI proposal</span>
                <span className="text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                  {providerLabel}
                </span>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1 rounded row-hover cursor-pointer"
                style={{ color: 'var(--t-ink-3)' }}
                aria-label="Close AI proposal"
              >
                <X size={15} strokeWidth={1.5} />
              </button>
            </div>

            {stage === 'preview' && (
              <div className="px-5 py-4 space-y-4">
                <div
                  className="rounded-[7px] p-3 flex items-start gap-2.5 text-xs leading-relaxed"
                  style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)' }}
                >
                  <ShieldAlert size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" style={{ color: 'var(--t-warn)' }} />
                  <span>
                    Nothing is sent until you confirm below. Only submit public notices or redacted
                    text — never private contacts or third-party emails.
                  </span>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs block" style={{ color: 'var(--t-ink-3)' }}>
                    Source text (editable before sending)
                  </label>
                  <textarea
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                    rows={3}
                    className="w-full rounded-[7px] p-3 text-[13px] leading-relaxed"
                    style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs block" style={{ color: 'var(--t-ink-3)' }}>
                    Instruction
                  </label>
                  <input
                    type="text"
                    value={userPrompt}
                    onChange={(e) => setUserPrompt(e.target.value)}
                    className="w-full h-9 px-3 rounded-[7px] text-[13px]"
                    style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                    Outbound payload preview
                  </div>
                  <pre
                    className="rounded-[7px] p-3 text-[11px] font-mono-num max-h-28 overflow-y-auto subtle-scroll whitespace-pre-wrap m-0"
                    style={{
                      backgroundColor: 'var(--t-bg)',
                      border: '1px solid var(--t-line)',
                      color: 'var(--t-ink-2)',
                    }}
                  >
                    {outboundPreview || 'Preparing preview...'}
                  </pre>
                </div>

                <label className="flex items-start gap-2.5 text-xs cursor-pointer" style={{ color: 'var(--t-ink-1)' }}>
                  <input
                    type="checkbox"
                    checked={confirmedPublic}
                    onChange={(e) => setConfirmedPublic(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    I reviewed the payload above and confirm it contains only public notices or
                    redacted text.
                  </span>
                </label>

                {execError && (
                  <div className="text-xs" style={{ color: 'var(--t-danger)' }}>
                    {execError}
                  </div>
                )}
              </div>
            )}

            {stage !== 'preview' && plan && (
              <div className="px-5 py-4 space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2" style={{ color: 'var(--t-ink-2)' }}>
                  <span>{plan.summary}</span>
                  <span className="font-mono-num shrink-0" style={{ color: 'var(--t-ok)' }}>
                    {Math.round(plan.confidence * 100)}% confidence
                  </span>
                </div>

                <div className="space-y-2.5 pt-2" style={{ borderTop: '1px solid var(--t-line)' }}>
                  {plan.operations.map((op, idx) => {
                    const done = completedSteps > idx;
                    if (op.tool === 'ask_clarification') {
                      return (
                        <div key={idx} className="rounded-[7px] p-3 space-y-2" style={{ backgroundColor: 'var(--t-surface)' }}>
                          <div className="font-medium">{op.question}</div>
                          <div className="flex flex-wrap gap-1.5">
                            {op.options.map((opt) => (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => {
                                  setUserPrompt((p) => `${p} (${opt})`);
                                  setStage('preview');
                                }}
                                className="h-7 px-2.5 rounded-[6px] text-xs row-hover cursor-pointer"
                                style={{ backgroundColor: 'var(--t-elevated)', color: 'var(--t-ink-1)' }}
                              >
                                {opt}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div key={idx} className="flex items-start gap-2.5 font-mono-num">
                        <span className="mt-0.5 shrink-0" style={{ color: done ? 'var(--t-ok)' : 'var(--t-ink-3)' }}>
                          {done ? <Check size={14} strokeWidth={1.75} /> : <ChevronRight size={14} strokeWidth={1.5} />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div style={{ color: 'var(--t-ink-1)' }}>{op.tool}</div>
                          <div style={{ color: 'var(--t-ink-3)' }}>
                            {op.tool === 'update_item'
                              ? `Update item ${op.itemId.slice(0, 8)} · ${op.reason}`
                              : `${op.title} · ${op.reason}`}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {execError && (
                  <div className="text-xs" style={{ color: 'var(--t-danger)' }}>
                    {execError}
                  </div>
                )}
              </div>
            )}

            <div
              className="px-5 py-3 flex items-center justify-between gap-3"
              style={{ borderTop: '1px solid var(--t-line)' }}
            >
              <div className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                {stage === 'preview' ? 'Opt-in per item' : 'Validated · undoable'}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-8 px-3 rounded-[7px] text-xs row-hover cursor-pointer"
                  style={{ color: 'var(--t-ink-2)' }}
                >
                  Dismiss
                </button>
                {stage === 'preview' ? (
                  <button
                    type="button"
                    disabled={busy || !confirmedPublic || !rawText.trim() || !previewHash}
                    onClick={() => void handleGenerateProposal()}
                    className="h-8 px-3.5 rounded-[7px] text-xs font-medium disabled:opacity-45 cursor-pointer"
                    style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                  >
                    {busy ? 'Generating...' : 'Generate proposal'}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={stage === 'executing' || hasOnlyClarification}
                    onClick={() => void handleApprovePlan()}
                    className="h-8 px-3.5 rounded-[7px] text-xs font-medium disabled:opacity-50 cursor-pointer"
                    style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
                  >
                    {stage === 'executing'
                      ? 'Applying...'
                      : `Approve ${plan?.operations.length ?? 0} actions`}
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default AiConsoleModal;
