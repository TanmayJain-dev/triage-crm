import { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Plus, X } from 'lucide-react';
import { BUCKETS, ITEM_KINDS } from '@triage/shared';
import type { Bucket, ItemKind } from '@triage/shared';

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
  const [dueDate, setDueDate] = useState(() =>
    new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)
  );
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
          <motion.form
            initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.98, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: 4 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            onSubmit={handleSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[480px] glass-console rounded-[14px] overflow-hidden"
            style={{ border: '1px solid rgba(255,255,255,0.16)', color: '#f4f2ed' }}
          >
            <div
              className="px-5 py-3 flex items-center justify-between"
              style={{ borderBottom: '1px solid rgba(255,255,255,0.09)' }}
            >
              <span className="text-[13px] font-medium">Capture item to offline outbox</span>
              <button
                type="button"
                onClick={onClose}
                className="p-1 rounded cursor-pointer"
                style={{ color: '#b8b4aa' }}
                aria-label="Close capture sheet"
              >
                <X size={15} strokeWidth={1.5} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <input
                type="text"
                required
                autoFocus
                placeholder="Title (e.g. Discrete Math Unit 3 assignment PDF)"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full h-10 px-3 rounded-[8px] text-[14px] focus:outline-none"
                style={{
                  backgroundColor: 'rgba(255,255,255,0.06)',
                  border: '1px solid rgba(255,255,255,0.14)',
                  color: '#f4f2ed',
                }}
              />

              <textarea
                rows={3}
                placeholder="Paste notice text, notes, or links..."
                value={bodyMd}
                onChange={(e) => setBodyMd(e.target.value)}
                className="w-full p-3 rounded-[8px] text-[13px] leading-relaxed focus:outline-none"
                style={{
                  backgroundColor: 'rgba(255,255,255,0.05)',
                  border: '1px solid rgba(255,255,255,0.12)',
                  color: '#eae7df',
                }}
              />

              <div className="grid grid-cols-3 gap-2.5 text-xs">
                <div className="space-y-1">
                  <label className="block" style={{ color: '#949087' }}>
                    Bucket
                  </label>
                  <select
                    value={bucket}
                    onChange={(e) => setBucket(e.target.value as Bucket)}
                    className="w-full h-8 px-2 rounded-[7px]"
                    style={{
                      backgroundColor: '#121319',
                      border: '1px solid rgba(255,255,255,0.14)',
                      color: '#f4f2ed',
                    }}
                  >
                    {BUCKETS.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block" style={{ color: '#949087' }}>
                    Kind
                  </label>
                  <select
                    value={kind}
                    onChange={(e) =>
                      setKind(e.target.value as Exclude<ItemKind, 'conflict_review'>)
                    }
                    className="w-full h-8 px-2 rounded-[7px]"
                    style={{
                      backgroundColor: '#121319',
                      border: '1px solid rgba(255,255,255,0.14)',
                      color: '#f4f2ed',
                    }}
                  >
                    {selectableKinds.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block" style={{ color: '#949087' }}>
                    Due date
                  </label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full h-8 px-2 rounded-[7px] font-mono-num"
                    style={{
                      backgroundColor: '#121319',
                      border: '1px solid rgba(255,255,255,0.14)',
                      color: '#f4f2ed',
                    }}
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: '#b8b4aa' }}>
                <input
                  type="checkbox"
                  checked={isMilestone}
                  onChange={(e) => setIsMilestone(e.target.checked)}
                />
                <span>Mark as timeline milestone</span>
              </label>
            </div>

            <div
              className="px-5 py-3 flex items-center justify-between"
              style={{
                backgroundColor: 'var(--t-console-foot)',
                borderTop: '1px solid rgba(255,255,255,0.09)',
              }}
            >
              <span className="text-xs font-mono-num" style={{ color: '#949087' }}>
                Saved with durability: strict
              </span>
              <button
                type="submit"
                className="h-8 px-3.5 rounded-[8px] flex items-center gap-1.5 text-xs font-medium cursor-pointer"
                style={{ backgroundColor: '#e6c280', color: '#0c0a06' }}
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
