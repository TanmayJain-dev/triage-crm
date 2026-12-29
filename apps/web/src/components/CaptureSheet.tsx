import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Plus, X } from 'lucide-react';
import { BUCKETS, ITEM_KINDS, toLocalDateIso } from '@triage/shared';
import type { Bucket, ItemKind } from '@triage/shared';
import { Select } from './Select.tsx';

const BUCKET_LABELS: Record<Bucket, string> = {
  academic: 'Academics',
  project: 'Engineering',
  career: 'Career',
  notice: 'Notices',
  stash: 'Stash',
  personal: 'Personal',
};

interface CaptureSheetProps {
  open: boolean;
  onClose: () => void;
  onCreateItem: (input: {
    title: string;
    bodyMd: string;
    bucket: Bucket;
    kind: Exclude<ItemKind, 'conflict_review'>;
    dueAt: string | null;
    isMilestone: boolean;
  }) => void;
}

export function CaptureSheet({ open, onClose, onCreateItem }: CaptureSheetProps) {
  const prefersReducedMotion = useReducedMotion();
  const [title, setTitle] = useState('');
  const [bodyMd, setBodyMd] = useState('');
  const [bucket, setBucket] = useState<Bucket>('academic');
  const [kind, setKind] = useState<Exclude<ItemKind, 'conflict_review'>>('task');
  const [dueDate, setDueDate] = useState(() => toLocalDateIso());
  const [isMilestone, setIsMilestone] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onCreateItem({
      title: title.trim(),
      bodyMd: bodyMd.trim(),
      bucket,
      kind,
      dueAt: dueDate ? `${dueDate}T23:59:00+05:30` : null,
      isMilestone,
    });
    setTitle('');
    setBodyMd('');
    onClose();
  };

  const selectableKinds = ITEM_KINDS.filter(
    (k): k is Exclude<ItemKind, 'conflict_review'> => k !== 'conflict_review'
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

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
          <motion.form
            initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.985, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.985, y: 4 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            onSubmit={handleSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[480px] rounded-[12px] overflow-hidden"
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
              <span className="text-[13px] font-medium">New item</span>
              <button
                type="button"
                onClick={onClose}
                className="p-1 rounded row-hover cursor-pointer"
                style={{ color: 'var(--t-ink-3)' }}
                aria-label="Close capture dialog"
              >
                <X size={15} strokeWidth={1.5} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <input
                type="text"
                required
                autoFocus
                placeholder="What needs your attention?"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full h-10 px-3 rounded-[7px] text-[14px]"
                style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
              />

              <textarea
                rows={3}
                placeholder="Add details, links, or notes..."
                value={bodyMd}
                onChange={(e) => setBodyMd(e.target.value)}
                className="w-full p-3 rounded-[7px] text-[13px] leading-relaxed"
                style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
              />

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="space-y-1">
                  <span className="block" style={{ color: 'var(--t-ink-3)' }}>
                    Bucket
                  </span>
                  <Select
                    value={bucket}
                    onChange={(nextBucket) => setBucket(nextBucket)}
                    options={BUCKETS.map((b) => ({
                      value: b,
                      label: BUCKET_LABELS[b],
                    }))}
                    ariaLabel="Bucket"
                    className="w-full"
                  />
                </div>

                <div className="space-y-1">
                  <span className="block" style={{ color: 'var(--t-ink-3)' }}>
                    Type
                  </span>
                  <Select
                    value={kind}
                    onChange={(nextKind) => setKind(nextKind)}
                    options={selectableKinds.map((k) => ({
                      value: k,
                      label: k.charAt(0).toUpperCase() + k.slice(1),
                    }))}
                    ariaLabel="Type"
                    className="w-full"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="capture-due-date" className="block" style={{ color: 'var(--t-ink-3)' }}>
                    Due date
                  </label>
                  <input
                    id="capture-due-date"
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full h-8 px-2 rounded-[6px] font-mono-num"
                    style={{
                      backgroundColor: 'var(--t-surface)',
                      color: 'var(--t-ink-1)',
                      border: '1px solid var(--t-line)',
                    }}
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--t-ink-2)' }}>
                <input
                  type="checkbox"
                  checked={isMilestone}
                  onChange={(e) => setIsMilestone(e.target.checked)}
                  className="w-3.5 h-3.5 rounded cursor-pointer"
                  style={{ accentColor: 'var(--t-accent)' }}
                />
                <span>Mark as timeline milestone</span>
              </label>
            </div>

            <div
              className="px-5 py-3 flex items-center justify-between"
              style={{ borderTop: '1px solid var(--t-line)' }}
            >
              <span className="text-[11px]" style={{ color: 'var(--t-ink-3)' }}>
                Saved offline automatically
              </span>
              <button
                type="submit"
                className="h-8 px-3.5 rounded-[7px] flex items-center gap-1.5 text-xs font-medium cursor-pointer"
                style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
              >
                <Plus size={14} strokeWidth={1.75} />
                <span>Add item</span>
              </button>
            </div>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
