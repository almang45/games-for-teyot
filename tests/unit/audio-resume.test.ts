import { describe, expect, it, vi } from 'vitest';
import { keepAudioRunning } from '../../src/engine/audio/resume';

function setup(state: AudioContextState = 'running') {
  const context = Object.assign(new EventTarget(), {
    state,
    resume: vi.fn(() => {
      context.state = 'running';
      return Promise.resolve();
    }),
  });
  const page = Object.assign(new EventTarget(), {
    visibilityState: 'visible',
  });
  const log = { info: vi.fn(), warn: vi.fn() };
  const start = (): void => {
    keepAudioRunning(context as unknown as AudioContext, page as unknown as Document, log);
  };
  const become = (next: AudioContextState): void => {
    context.state = next;
    context.dispatchEvent(new Event('statechange'));
  };
  return { context, page, log, start, become };
}

describe('keepAudioRunning (ARCHITECTURE §7)', () => {
  it('leaves running audio alone', () => {
    const { context, page, start } = setup();
    start();
    page.dispatchEvent(new Event('pointerup'));
    expect(context.resume).not.toHaveBeenCalled();
  });

  it('waits while the app is hidden and resumes when it is visible again', async () => {
    const { context, page, log, start, become } = setup();
    start();
    page.visibilityState = 'hidden';
    become('suspended');
    expect(context.resume).not.toHaveBeenCalled();

    page.visibilityState = 'visible';
    page.dispatchEvent(new Event('visibilitychange'));
    expect(context.resume).toHaveBeenCalledOnce();
    await vi.waitFor(() => {
      expect(log.info).toHaveBeenCalledWith('audio.resumed', {
        trigger: 'visibilitychange',
        audioState: 'running',
      });
    });
  });

  it('resumes when the audio is suspended while the app is visible', () => {
    const { context, start, become } = setup();
    start();
    become('suspended');
    expect(context.resume).toHaveBeenCalledOnce();
  });

  it('logs a refused resume and tries again on the next tap', async () => {
    const { context, page, log, start, become } = setup();
    context.resume.mockRejectedValueOnce(new Error('needs a gesture'));
    start();
    become('suspended');
    await vi.waitFor(() => {
      expect(log.warn).toHaveBeenCalledWith('audio.resume_failed', {
        trigger: 'statechange',
        error: 'Error: needs a gesture',
      });
    });
    page.dispatchEvent(new Event('pointerup'));
    expect(context.state).toBe('running');
  });

  it('tries at once when the Mulai unlock failed', () => {
    const { context, start } = setup('suspended');
    start();
    expect(context.resume).toHaveBeenCalledOnce();
  });

  it('stops listening once the audio is closed', () => {
    const { context, page, start, become } = setup();
    start();
    become('closed');
    context.state = 'suspended';
    page.dispatchEvent(new Event('pointerup'));
    expect(context.resume).not.toHaveBeenCalled();
  });
});
