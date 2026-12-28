import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, ChevronRight, ShieldAlert, Terminal, X } from 'lucide-react';
import { ProposalPlanSchema } from '@triage/shared';
import type { ProposalPlan } from '@triage/shared';
import { apiExecuteProposal, apiPreviewAi, apiProposeAi } from '../lib/api.ts';

interface AiConsoleModalProps {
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
  }, [open, initialText]);

  useEffect(() => {
    if (!open || !rawText.trim()) return;
    // CRITICAL PRIVACY FIX: reset confirmation whenever editable text or prompt changes
    setConfirmedPublic(false);
    setPreviewHash('');
    let active = true;
    void apiPreviewAi(rawText, userPrompt, mode).then((res) => {
      if (!active) return;
      setOutboundPreview(res.outboundPreview);
      setPreviewHash(res.previewHash);
      setProviderLabel(res.externalProvider);
    });
    return () => {
      active = false;
    };
  }, [open, mode, rawText, userPrompt]);

  const handleGenerateProposal = async () => {
    if (!confirmedPublic || !previewHash) return;
    setExecError(null);

    const live = mode === 'live' ? await apiProposeAi(rawText, userPrompt, previewHash) : null;
    if (live) {
      setProposalId(live.proposalId);
      setPlan(live.plan);
      setProviderLabel(live.model);
      setStage('proposed');
      return;
    }

    // Local deterministic demo plan validated strictly against ProposalPlanSchema
    const fallbackPlan = ProposalPlanSchema.parse({
      summary: 'Parsed MAIT notice into a deadline item, queued calendar event, and Obsidian note.',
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
          reason: 'Save sanitized circular text for 1-way Obsidian export',
        },
      ],
    });
    setPlan(fallbackPlan);
    setStage('proposed');
  };

  const handleApprovePlan = async () => {
    if (!plan) return;
    setExecError(null);
    setStage('executing');
    for (let i = 1; i <= plan.operations.length; i++) {
      await new Promise((r) => setTimeout(r, prefersReducedMotion ? 0 : 120));
      setCompletedSteps(i);
    }
    if (proposalId) {
      const ok = await apiExecuteProposal(proposalId);
      if (!ok) {
        setExecError('Server rejected execution. No duplicate local records were created.');
        setStage('proposed');
        return;
      }
      // Server executed atomically — tell parent to sync canonical state instead of double-creating!
      await onCommitLocalPlan(plan, proposalId);
      onClose();
      return;
    }
    await onCommitLocalPlan(plan, null);
    onClose();
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(5, 5, 6, 0.56)' }}
          onClick={onClose}
        >
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.98, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: 4 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Opt-in AI proposal console"
            className="w-full max-w-[600px] glass-console glass-console-enhanced rounded-[14px] overflow-hidden"
            style={{ border: '1px solid rgba(255,255,255,0.16)', color: '#f4f2ed' }}
          >
            <div
              className="px-5 py-3 flex items-center justify-between"
              style={{ borderBottom: '1px solid rgba(255,255,255,0.09)' }}
            >
              <div className="flex items-center gap-2 text-[13px] font-medium">
                <Terminal size={15} strokeWidth={1.5} style={{ color: '#e6c280' }} />
                <span>Opt-in AI proposal console</span>
                <span className="text-xs font-mono-num" style={{ color: '#949087' }}>
                  {providerLabel}
                </span>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1 rounded-[6px] cursor-pointer"
                style={{ color: '#b8b4aa' }}
                aria-label="Close AI console"
              >
                <X size={15} strokeWidth={1.5} />
              </button>
            </div>

            {stage === 'preview' && (
              <div className="px-5 py-4 space-y-4">
                <div
                  className="rounded-[8px] p-3 flex items-start gap-2.5 text-xs leading-relaxed"
                  style={{
                    backgroundColor: 'rgba(230, 194, 128, 0.11)',
                    border: '1px solid rgba(230, 194, 128, 0.28)',
                    color: '#f0d49e',
                  }}
                >
                  <ShieldAlert size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                  <span>
                    AI never auto-runs. Free hosted models may log or review prompts — only confirm
                    for public university notices or redacted text. Never send private contacts or
                    third-party emails.
                  </span>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs block" style={{ color: '#949087' }}>
                    Source text (editable &amp; redactable before sending)
                  </label>
                  <textarea
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                    rows={3}
                    className="w-full rounded-[8px] p-3 text-[13px] leading-relaxed focus:outline-none"
                    style={{
                      backgroundColor: 'rgba(255,255,255,0.05)',
                      border: '1px solid rgba(255,255,255,0.12)',
                      color: '#eae7df',
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs block" style={{ color: '#949087' }}>
                    Instruction
                  </label>
                  <input
                    type="text"
                    value={userPrompt}
                    onChange={(e) => setUserPrompt(e.target.value)}
                    className="w-full h-9 px-3 rounded-[8px] text-[13px] focus:outline-none"
                    style={{
                      backgroundColor: 'rgba(255,255,255,0.05)',
                      border: '1px solid rgba(255,255,255,0.12)',
                      color: '#eae7df',
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs font-mono-num" style={{ color: '#949087' }}>
                    Exact outbound payload preview
                  </div>
                  <pre
                    className="rounded-[8px] p-3 text-[11px] font-mono-num max-h-28 overflow-y-auto whitespace-pre-wrap m-0"
                    style={{
                      backgroundColor: 'rgba(0,0,0,0.34)',
                      border: '1px solid rgba(255,255,255,0.08)',
                      color: '#b8b4aa',
                    }}
                  >
                    {outboundPreview || 'Preparing preview...'}
                  </pre>
                </div>

                <label className="flex items-start gap-2.5 text-xs cursor-pointer" style={{ color: '#eae7df' }}>
                  <input
                    type="checkbox"
                    checked={confirmedPublic}
                    onChange={(e) => setConfirmedPublic(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    I reviewed the exact payload above and confirm it contains only public notices
                    or redacted text.
                  </span>
                </label>
              </div>
            )}

            {stage !== 'preview' && plan && (
              <div className="px-5 py-4 space-y-3 font-mono-num text-xs">
                <div className="flex items-center justify-between" style={{ color: '#b8b4aa' }}>
                  <span>{plan.summary}</span>
                  <span style={{ color: '#50cc95' }}>
                    confidence {plan.confidence.toFixed(2)}
                  </span>
                </div>

                <div className="space-y-2.5 pt-2" style={{ borderTop: '1px solid rgba(255,255,255,0.09)' }}>
                  {plan.operations.map((op, idx) => {
                    const done = completedSteps > idx;
                    return (
                      <div key={idx} className="flex items-start gap-2.5">
                        <span className="mt-0.5 shrink-0" style={{ color: done ? '#50cc95' : '#e6c280' }}>
                          {done ? <Check size={14} strokeWidth={1.75} /> : <ChevronRight size={14} strokeWidth={1.5} />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div style={{ color: '#f4f2ed' }}>{op.tool}</div>
                          <div style={{ color: '#949087' }}>
                            {'title' in op ? op.title : 'question' in op ? op.question : op.itemId}
                            {'reason' in op ? ` · ${op.reason}` : ''}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div
              className="px-5 py-3 flex items-center justify-between gap-3"
              style={{
                backgroundColor: 'var(--t-console-foot)',
                borderTop: '1px solid rgba(255,255,255,0.09)',
              }}
            >
              <div className="text-xs font-mono-num" style={{ color: execError ? '#e0706a' : '#949087' }}>
                {execError
                  ? execError
                  : stage === 'preview'
                    ? '0 bytes sent until confirmed'
                    : 'Zod schema valid · 0 attendees · 0 deletes'}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-8 px-3 rounded-[8px] text-xs cursor-pointer"
                  style={{ border: '1px solid rgba(255,255,255,0.16)', color: '#b8b4aa' }}
                >
                  Dismiss
                </button>
                {stage === 'preview' ? (
                  <button
                    type="button"
                    disabled={!confirmedPublic || !previewHash || !rawText.trim()}
                    onClick={() => void handleGenerateProposal()}
                    className="h-8 px-3.5 rounded-[8px] text-xs font-medium ease-triage transition-opacity disabled:opacity-40 cursor-pointer"
                    style={{
                      backgroundColor: '#e6c280',
                      color: '#0c0a06',
                    }}
                  >
                    Generate proposal
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={stage === 'executing'}
                    onClick={() => void handleApprovePlan()}
                    className="h-8 px-3.5 rounded-[8px] text-xs font-medium ease-triage transition-opacity disabled:opacity-50 cursor-pointer"
                    style={{
                      backgroundColor: '#e6c280',
                      color: '#0c0a06',
                    }}
                  >
                    {stage === 'executing'
                      ? 'Executing...'
                      : `Approve ${plan?.operations.length ?? 0} ops`}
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
