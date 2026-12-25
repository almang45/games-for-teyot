/** PRD US-SESSION-02: how long the house sleeps after the bedtime ending, unless a new day comes. */
export const COOLDOWN_MS = 30 * 60_000;
/** PRD US-SESSION-01: how far a round may run past the limit. */
export const OVERTIME_MS = 60_000;
/** PRD US-HOUSE-04: the last stretch of a session is dusk. */
export const DUSK_MS = 120_000;

/** The last session on this device, as stored. Times are epoch ms. */
export interface PlayState {
  /** Time played, without the time the app was in the background. */
  readonly playedMs: number;
  readonly lastPlayedAt: number;
  /** When the bedtime ending began; absent while the session still has time left. */
  readonly endedAt?: number | undefined;
}

export type NextSession = 'new' | 'resume' | 'asleep';

/**
 * What a launch leads to. A session cut short (the app closed, a crash) goes on where it stopped,
 * so reopening the app doesn't restart her time.
 */
export function nextSession(
  last: PlayState | undefined,
  now: Date,
  cooldown: boolean,
): NextSession {
  if (!last) return 'new';
  const since = last.endedAt ?? last.lastPlayedAt;
  const gone = now.getTime() - since;
  // A device clock set back must not lock her out, so a time in the future counts as long ago.
  const recent =
    gone >= 0 && gone < COOLDOWN_MS && new Date(since).toDateString() === now.toDateString();
  if (!recent) return 'new';
  if (last.endedAt === undefined) return 'resume';
  return cooldown ? 'asleep' : 'new';
}

/** 0 in the morning, 1 from the start of dusk (PRD US-HOUSE-04). */
export const dayProgress = (playedMs: number, limitMs: number): number =>
  Math.min(1, Math.max(0, playedMs / (limitMs - DUSK_MS)));
