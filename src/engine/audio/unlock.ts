/**
 * Browsers keep an AudioContext suspended until a user gesture. The context is created at startup
 * (silent) and resumed inside the "Mulai" tap handler (PRD US-AUD-01).
 */
// Generous next to the 300 ms target: a slow resume should still play, only a hung one is cut off.
export const UNLOCK_TIMEOUT_MS = 1000;

/** How the unlock went: `attempts` is 2 when the first resume() missed its window (#35). */
export interface Unlocked {
  readonly attempts: number;
}

class ResumeTimeout extends Error {
  override readonly name = 'ResumeTimeout';
}

/**
 * Resumes the context, waiting at most `timeoutMs` per attempt. A busy device can miss the first
 * window (#35, WebKit under load), so a second resume() gets one more window, still inside the
 * tap's user activation; the first call may also land then. Two misses throw, and the game plays
 * silently rather than keep Theia on the start screen.
 */
export async function unlockAudio(
  context: AudioContext,
  timeoutMs: number = UNLOCK_TIMEOUT_MS,
): Promise<Unlocked> {
  if (context.state === 'running') return { attempts: 0 };
  // resume() can stay pending forever (no valid user activation, Safari interruption); never let
  // that hold the start screen hostage.
  const first = context.resume();
  let attempts = 1;
  try {
    await withTimeout(first, timeoutMs, 'AudioContext.resume()');
  } catch (err) {
    if (!(err instanceof ResumeTimeout)) throw err;
    attempts = 2;
    await withTimeout(
      Promise.race([first, context.resume()]),
      timeoutMs,
      'AudioContext.resume(), retried',
    );
  }
  // resume() can settle without starting (e.g. iOS interruption); re-read the live state.
  const state = context.state as AudioContextState;
  if (state !== 'running') {
    throw new Error(`AudioContext did not start after the gesture (state: ${state})`);
  }
  return { attempts };
}

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new ResumeTimeout(`${what} did not settle within ${ms} ms`));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
  });
}
