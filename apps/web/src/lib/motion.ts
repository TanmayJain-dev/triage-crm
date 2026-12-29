/**
 * Shared calm, GPU-composited motion primitives for Triage (Linear / Raycast tempo).
 * Animates strictly transform/opacity (no blur/filter churn on low-end GPUs).
 */

export const TRIAGE_EASE = [0.22, 1, 0.36, 1] as const;

export const SNAP_SPRING = {
  type: 'spring' as const,
  stiffness: 460,
  damping: 38,
  mass: 0.78,
};

export const POPOVER_TRANSITION = {
  duration: 0.14,
  ease: TRIAGE_EASE,
};

export const VIEW_TRANSITION = {
  duration: 0.15,
  ease: TRIAGE_EASE,
};

export const LIST_EXIT = {
  opacity: 0,
  y: -6,
  scale: 0.985,
  transition: { duration: 0.16, ease: TRIAGE_EASE },
};
