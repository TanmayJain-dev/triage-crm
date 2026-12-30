import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Check, ChevronDown } from 'lucide-react';
import { POPOVER_TRANSITION } from '../lib/motion.ts';

export interface SelectOption<T extends string | number = string> {
  value: T;
  label: string;
  hint?: string;
}

interface SelectProps<T extends string | number = string> {
  value: T;
  onChange: (value: T) => void;
  options: Array<SelectOption<T>>;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  menuClassName?: string;
  size?: 'sm' | 'md';
  disabled?: boolean;
  align?: 'left' | 'right';
}

export function Select<T extends string | number = string>({
  value,
  onChange,
  options,
  placeholder = 'Select…',
  ariaLabel,
  className = '',
  menuClassName = '',
  size = 'md',
  disabled = false,
  align = 'left',
}: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    openUp: boolean;
    maxHeight: number;
  }>({ top: 0, left: 0, width: 160, openUp: false, maxHeight: 240 });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const estimatedHeight = Math.min(260, options.length * 32 + 12);
    const openUp = spaceBelow < Math.min(estimatedHeight, 160) && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(260, openUp ? spaceAbove : spaceBelow));
    const width = Math.max(rect.width, 132);
    const rawLeft = align === 'right' ? rect.right - width : rect.left;
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, rawLeft));
    const top = openUp ? rect.top - 6 : rect.bottom + 6;
    setCoords({ top, left, width, openUp, maxHeight });
  }, [open, options.length, align]);

  useEffect(() => {
    if (!open) return;
    setHighlighted(selectedIndex >= 0 ? selectedIndex : 0);

    const onWindowScrollOrResize = () => {
      setOpen(false);
    };
    window.addEventListener('resize', onWindowScrollOrResize);
    return () => window.removeEventListener('resize', onWindowScrollOrResize);
  }, [open, selectedIndex]);

  useEffect(() => {
    if (!open) return;
    // Focus active option container so Arrow/Escape work smoothly even without moving mouse
    menuRef.current?.focus({ preventScroll: true });
  }, [open]);

  const commit = (opt: SelectOption<T>) => {
    onChange(opt.value);
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      // Stop propagation so enclosing drawers/modals (InspectorPane, CaptureSheet) stay open!
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      setHighlighted((h) => (h + 1) % Math.max(1, options.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      setHighlighted((h) => (h - 1 + Math.max(1, options.length)) % Math.max(1, options.length));
    } else if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      setHighlighted(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      setHighlighted(Math.max(0, options.length - 1));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      const target = options[highlighted];
      if (target) commit(target);
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  const heightClass = size === 'sm' ? 'h-7 px-2 text-xs' : 'h-8 px-2.5 text-xs';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => !disabled && setOpen((o) => !o)}
        onKeyDown={handleKeyDown}
        className={`inline-flex items-center justify-between gap-2 rounded-[6px] text-left cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ease-triage transition-colors ${heightClass} ${className}`}
        style={{
          backgroundColor: 'var(--t-surface)',
          color: selectedOption ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
          border: `1px solid ${open ? 'var(--t-line-strong)' : 'var(--t-line)'}`,
        }}
      >
        <span className="truncate">{selectedOption ? selectedOption.label : placeholder}</span>
        <ChevronDown
          size={13}
          strokeWidth={1.5}
          className={`shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          style={{ color: 'var(--t-ink-3)' }}
        />
      </button>

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.1 }}
                className="fixed inset-0 z-[1900]"
                onMouseDown={(e) => {
                  e.stopPropagation();
                  setOpen(false);
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <motion.div
                  ref={menuRef}
                  id={listboxId}
                  role="listbox"
                  tabIndex={-1}
                  aria-label={ariaLabel}
                  onMouseDown={(e) => e.stopPropagation()}
                  onKeyDown={handleKeyDown}
                  initial={{ opacity: 0, scale: 0.96, y: coords.openUp ? 4 : -4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97, y: coords.openUp ? 3 : -3 }}
                  transition={POPOVER_TRANSITION}
                  className={`fixed rounded-[8px] p-1 overflow-y-auto subtle-scroll focus:outline-none ${menuClassName}`}
                  style={{
                    top: coords.openUp ? undefined : coords.top,
                    bottom: coords.openUp ? window.innerHeight - coords.top : undefined,
                    left: coords.left,
                    minWidth: coords.width,
                    maxWidth: Math.min(280, window.innerWidth - 16),
                    maxHeight: coords.maxHeight,
                    transformOrigin: `${coords.openUp ? 'bottom' : 'top'} ${align}`,
                    backgroundColor: 'var(--t-elevated)',
                    border: '1px solid var(--t-line-strong)',
                    boxShadow: 'var(--t-shadow-modal)',
                    color: 'var(--t-ink-1)',
                  }}
                >
                  {options.length === 0 ? (
                    <div className="px-2.5 py-2 text-xs" style={{ color: 'var(--t-ink-3)' }}>
                      No options
                    </div>
                  ) : (
                    options.map((opt, idx) => {
                      const isSelected = opt.value === value;
                      const isHighlighted = idx === highlighted;
                      return (
                        <button
                          key={String(opt.value)}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onMouseEnter={() => setHighlighted(idx)}
                          onClick={() => commit(opt)}
                          className="w-full px-2.5 py-1.5 rounded-[5px] flex items-center justify-between gap-2 text-left text-xs cursor-pointer"
                          style={{
                            backgroundColor: isHighlighted
                              ? 'var(--t-active)'
                              : isSelected
                                ? 'var(--t-hover)'
                                : 'transparent',
                            color: isSelected ? 'var(--t-ink-1)' : 'var(--t-ink-2)',
                            fontWeight: isSelected ? 500 : 400,
                          }}
                        >
                          <span className="truncate">{opt.label}</span>
                          <span className="flex items-center gap-1.5 shrink-0">
                            {opt.hint && (
                              <span className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                                {opt.hint}
                              </span>
                            )}
                            {isSelected && (
                              <Check size={12} strokeWidth={2} style={{ color: 'var(--t-accent)' }} />
                            )}
                          </span>
                        </button>
                      );
                    })
                  )}
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </>
  );
}
