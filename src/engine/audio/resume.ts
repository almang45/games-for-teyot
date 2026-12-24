import type { Logger } from '../../log';

type AudioLog = Pick<Logger, 'info' | 'warn'>;

/**
 * Brings the audio back after the browser suspended it, e.g. while the app was in the background
 * (ARCHITECTURE §7). Without it the voice queue waits forever on the clip that was playing.
 * Call it only after the Mulai tap, which stays the one unlock (US-AUD-01). It stops by itself when
 * the context closes.
 */
export function keepAudioRunning(context: AudioContext, page: Document, log: AudioLog): void {
  const listeners = new AbortController();
  const { signal } = listeners;

  const resume = (trigger: string): void => {
    if (context.state === 'closed') {
      listeners.abort();
      return;
    }
    if (context.state === 'running' || page.visibilityState !== 'visible') return;
    context.resume().then(
      () => {
        log.info('audio.resumed', { trigger, audioState: context.state });
      },
      (err: unknown) => {
        // Not fatal: the next tap tries again, with a user activation.
        log.warn('audio.resume_failed', { trigger, error: String(err) });
      },
    );
  };

  for (const [target, event] of [
    [context, 'statechange'],
    [page, 'visibilitychange'],
    // Safari may only resume inside a gesture, and a touch counts as one on release.
    [page, 'pointerup'],
  ] as const) {
    target.addEventListener(
      event,
      () => {
        resume(event);
      },
      { signal },
    );
  }
  resume('start');
}
