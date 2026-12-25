import type { MotionEntry, REQUIRED_MOMENTS } from '../../contracts/motion.ts';

/**
 * Stand-ins for the `design/motion.json` moments the scenes use, under the same keys, until
 * Antigravity delivers it (AGENTS.md: placeholders unblock logic). Values sit within the brief's caps.
 */
export const placeholderMotion = {
  'house.room-zoom': { kind: 'transition', duration: 600, easing: 'Sine.easeInOut' },
  bedtime: { kind: 'sequence', duration: 2600, easing: 'Sine.easeInOut' },
  'trace.snap': { kind: 'feedback', duration: 240, easing: 'Cubic.easeOut' },
  'trace.miss-fade': { kind: 'feedback', duration: 380, easing: 'Sine.easeOut' },
} as const satisfies Partial<Record<keyof typeof REQUIRED_MOMENTS, MotionEntry>>;
