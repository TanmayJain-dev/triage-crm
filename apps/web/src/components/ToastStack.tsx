import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  RotateCcw,
  X,
  XCircle,
} from 'lucide-react';
import { SNAP_SPRING, TRIAGE_EASE } from '../lib/motion.ts';

export type ToastTone = 'info' | 'success' | 'warning' | 'error' | 'progress';

export interface ToastItem {
  id: string;
  tone: ToastTone;
  title: string;
  description?: string;
  durationMs?: number; // 0 / undefined for persistent error/progress
  actionLabel?: string;
  onAction?: () => void;
  dismissible?: boolean;
}

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

function toneMeta(tone: ToastTone) {
  switch (tone) {
    case 'success':
      return {
        icon: CheckCircle2,
        accent: 'var(--t-ok)',
        border: 'var(--t-line-strong)',
        role: 'status' as const,
      };
    case 'warning':
      return {
        icon: AlertTriangle,
        accent: 'var(--t-warn)',
        border: 'var(--t-warn)',
        role: 'status' as const,
      };
    case 'error':
      return {
        icon: XCircle,
        accent: 'var(--t-danger)',
        border: 'var(--t-danger)',
        role: 'alert' as const,
      };
    case 'progress':
      return {
        icon: Loader2,
        accent: 'var(--t-accent)',
        border: 'var(--t-line-strong)',
        role: 'status' as const,
      };
    default:
      return {
        icon: Info,
        accent: 'var(--t-ink-2)',
        border: 'var(--t-line-strong)',
        role: 'status' as const,
      };
  }
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  const visible = toasts.slice(-4);

  return (
    <div
      className="fixed bottom-20 md:bottom-5 right-3 md:right-5 z-[1800] flex flex-col gap-2 w-[calc(100vw-24px)] max-w-[380px] pointer-events-none"
      aria-live="polite"
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {visible.map((toast) => {
          const meta = toneMeta(toast.tone);
          const Icon = meta.icon;
          const isPersistent = toast.tone === 'error' || toast.tone === 'progress';
          const durationSec = toast.durationMs ? toast.durationMs / 1000 : 0;

          return (
            <motion.div
              key={toast.id}
              layout
              role={meta.role}
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{
                opacity: 0,
                y: 8,
                scale: 0.96,
                transition: { duration: 0.14, ease: TRIAGE_EASE },
              }}
              transition={SNAP_SPRING}
              className="pointer-events-auto relative overflow-hidden rounded-[10px] px-3.5 py-3 flex items-start gap-2.5 text-xs"
              style={{
                backgroundColor: 'var(--t-elevated)',
                border: `1px solid ${toast.tone === 'error' ? meta.border : 'var(--t-line-strong)'}`,
                boxShadow: 'var(--t-shadow-modal)',
                color: 'var(--t-ink-1)',
              }}
            >
              <Icon
                size={15}
                strokeWidth={1.75}
                className={`mt-0.5 shrink-0 ${toast.tone === 'progress' ? 'animate-spin' : ''}`}
                style={{ color: meta.accent }}
              />

              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="font-medium leading-snug">{toast.title}</div>
                {toast.description && (
                  <div className="text-[11px] leading-relaxed" style={{ color: 'var(--t-ink-2)' }}>
                    {toast.description}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {toast.actionLabel && toast.onAction && (
                  <button
                    type="button"
                    onClick={() => {
                      const fn = toast.onAction;
                      if (!isPersistent) onDismiss(toast.id);
                      fn?.();
                    }}
                    className="h-6 px-2.5 rounded-[5px] inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer"
                    style={{
                      backgroundColor:
                        toast.tone === 'error' ? 'var(--t-danger)' : 'var(--t-primary-bg)',
                      color:
                        toast.tone === 'error' ? 'var(--t-danger-fg)' : 'var(--t-primary-fg)',
                    }}
                  >
                    {toast.tone === 'error' && <RotateCcw size={10} strokeWidth={2} />}
                    <span>{toast.actionLabel}</span>
                  </button>
                )}

                {toast.dismissible !== false && (
                  <button
                    type="button"
                    onClick={() => onDismiss(toast.id)}
                    className="p-1 rounded row-hover cursor-pointer"
                    style={{ color: 'var(--t-ink-3)' }}
                    aria-label="Dismiss notification"
                  >
                    <X size={13} strokeWidth={1.5} />
                  </button>
                )}
              </div>

              {/* Subtle GPU scaleX auto-dismiss progress hairline */}
              {!isPersistent && durationSec > 0 && (
                <motion.div
                  initial={{ scaleX: 1 }}
                  animate={{ scaleX: 0 }}
                  transition={{ duration: durationSec, ease: 'linear' }}
                  className="pointer-events-none absolute left-0 right-0 bottom-0 h-[2px] origin-left"
                  style={{ backgroundColor: meta.accent, opacity: 0.45 }}
                />
              )}
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
