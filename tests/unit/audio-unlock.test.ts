import { afterEach, describe, expect, it, vi } from 'vitest';
import { unlockAudio } from '../../src/engine/audio/unlock';

function fakeContext(initial: AudioContextState, afterResume: AudioContextState) {
  const ctx = {
    state: initial,
    resume: vi.fn(() => {
      ctx.state = afterResume;
      return Promise.resolve();
    }),
  };
  return { ctx, asAudio: ctx as unknown as AudioContext };
}

describe('unlockAudio (US-AUD-01)', () => {
  it('resumes a suspended context in one attempt', async () => {
    const { ctx, asAudio } = fakeContext('suspended', 'running');
    await expect(unlockAudio(asAudio)).resolves.toEqual({ attempts: 1 });
    expect(ctx.resume).toHaveBeenCalledOnce();
  });

  it('does nothing when already running', async () => {
    const { ctx, asAudio } = fakeContext('running', 'running');
    await expect(unlockAudio(asAudio)).resolves.toEqual({ attempts: 0 });
    expect(ctx.resume).not.toHaveBeenCalled();
  });

  it('fails loudly when the context stays suspended', async () => {
    const { asAudio } = fakeContext('suspended', 'suspended');
    await expect(unlockAudio(asAudio)).rejects.toThrow(/state: suspended/);
  });

  it('passes a failing resume() straight through, without a retry', async () => {
    const ctx = { state: 'suspended', resume: vi.fn(() => Promise.reject(new Error('denied'))) };
    await expect(unlockAudio(ctx as unknown as AudioContext)).rejects.toThrow('denied');
    expect(ctx.resume).toHaveBeenCalledOnce();
  });
});

describe('unlockAudio timeout (US-AUD-01: the start screen never sticks; #35)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A context whose resume() calls settle only when the test says so. */
  function slowContext() {
    const pending: (() => void)[] = [];
    const ctx = {
      state: 'suspended' as AudioContextState,
      resume: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            pending.push(() => {
              ctx.state = 'running';
              resolve();
            });
          }),
      ),
    };
    return { ctx, pending, asAudio: ctx as unknown as AudioContext };
  }

  it('retries once when the first resume() misses its window, and reports two attempts', async () => {
    vi.useFakeTimers();
    const { ctx, pending, asAudio } = slowContext();
    const unlocked = unlockAudio(asAudio, 500);
    await vi.advanceTimersByTimeAsync(500);
    expect(ctx.resume).toHaveBeenCalledTimes(2);
    pending[1]?.();
    await expect(unlocked).resolves.toEqual({ attempts: 2 });
  });

  it('takes the first resume() when it lands during the retry window', async () => {
    vi.useFakeTimers();
    const { pending, asAudio } = slowContext();
    const unlocked = unlockAudio(asAudio, 500);
    await vi.advanceTimersByTimeAsync(700);
    pending[0]?.();
    await expect(unlocked).resolves.toEqual({ attempts: 2 });
  });

  it('rejects when neither resume() settles', async () => {
    vi.useFakeTimers();
    const { ctx, asAudio } = slowContext();
    const unlocked = unlockAudio(asAudio, 500);
    const assertion = expect(unlocked).rejects.toThrow(
      'AudioContext.resume(), retried did not settle within 500 ms',
    );
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
    expect(ctx.resume).toHaveBeenCalledTimes(2);
  });
});
