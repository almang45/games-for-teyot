import { describe, expect, it, vi } from 'vitest';
import {
  AudioBus,
  DUCKED_MUSIC_GAIN,
  WebAudioVoicePlayer,
  type ClipAudio,
} from '../../src/engine/audio/playback';
import type { VoiceClip } from '../../src/engine/audio/voice';
import { createVoice } from '../../src/game/voice';
import { createAppLog } from '../../src/log';
import {
  PLACEHOLDER_PITCH_HZ,
  placeholderClips,
  placeholderLibrary,
  syllableCount,
} from '../../src/placeholder/voice';

const RATE = 8000;

/** Just enough of a BaseAudioContext: gains, buffer sources and buffers. */
function fakeContext(state: AudioContextState = 'running') {
  const sources: {
    buffer: unknown;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    onended: (() => void) | null;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }[] = [];
  const gains: { gain: { setTargetAtTime: ReturnType<typeof vi.fn> }; connect: unknown }[] = [];
  const ctx = {
    state,
    sampleRate: RATE,
    currentTime: 2,
    destination: {},
    createGain: vi.fn(() => {
      const g = { gain: { setTargetAtTime: vi.fn() }, connect: vi.fn() };
      gains.push(g);
      return g;
    }),
    createBufferSource: vi.fn(() => {
      const s = {
        buffer: null as unknown,
        onended: null as (() => void) | null,
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(() => s.onended?.()),
      };
      sources.push(s);
      return s;
    }),
    createBuffer: vi.fn((channels: number, length: number, rate: number) => {
      const data = new Float32Array(length);
      return {
        numberOfChannels: channels,
        length,
        sampleRate: rate,
        duration: length / rate,
        getChannelData: () => data,
      };
    }),
  };
  return { ctx, sources, gains, asContext: ctx as unknown as BaseAudioContext };
}

const clip: VoiceClip = { key: 'greet.welcome', kind: 'instruction', speaker: 'mama' };
const audio = { buffer: {} as AudioBuffer, offset: 1.5, duration: 0.8 } satisfies ClipAudio;

describe('AudioBus (US-VOICE-03: music ducks under the voice)', () => {
  it('routes both buses to the speakers and ducks only the music by 12 dB', () => {
    const { ctx, gains, asContext } = fakeContext();
    const bus = new AudioBus(asContext);
    expect(gains.map((g) => g.connect)).toEqual([expect.any(Function), expect.any(Function)]);
    expect(gains[0]?.connect).toHaveBeenCalledWith(ctx.destination);
    bus.duck(true);
    bus.duck(false);
    expect(gains[1]?.gain.setTargetAtTime.mock.calls).toEqual([
      [DUCKED_MUSIC_GAIN, 2, 0.08],
      [1, 2, 0.08],
    ]);
    expect(gains[0]?.gain.setTargetAtTime).not.toHaveBeenCalled();
    expect(20 * Math.log10(DUCKED_MUSIC_GAIN)).toBeCloseTo(-12);
  });
});

describe('WebAudioVoicePlayer', () => {
  it('plays the clip slice into the voice bus and settles when it ends', async () => {
    const { sources, asContext } = fakeContext();
    const bus = new AudioBus(asContext);
    const player = new WebAudioVoicePlayer(asContext, bus, () => Promise.resolve(audio));
    const played = player.play(clip);
    await Promise.resolve();
    const source = sources[0];
    expect(source?.buffer).toBe(audio.buffer);
    expect(source?.connect).toHaveBeenCalledWith(bus.voice);
    expect(source?.start).toHaveBeenCalledWith(0, 1.5, 0.8);
    source?.onended?.();
    await expect(played).resolves.toBe('played');
    expect(source?.disconnect).toHaveBeenCalled();
  });

  it('reports a clip cut short by stop()', async () => {
    const { asContext } = fakeContext();
    const player = new WebAudioVoicePlayer(asContext, new AudioBus(asContext), () =>
      Promise.resolve(audio),
    );
    const played = player.play(clip);
    await Promise.resolve();
    player.stop();
    await expect(played).resolves.toBe('stopped');
  });

  it('never starts a clip stopped while it was still loading', async () => {
    const { sources, asContext } = fakeContext();
    let loaded: (a: ClipAudio) => void = () => undefined;
    const player = new WebAudioVoicePlayer(
      asContext,
      new AudioBus(asContext),
      () => new Promise((resolve) => (loaded = resolve)),
    );
    const played = player.play(clip);
    player.stop();
    loaded(audio);
    await expect(played).resolves.toBe('stopped');
    expect(sources).toEqual([]);
  });

  it('skips a clip while the audio is suspended, so the queue never hangs', async () => {
    const { sources, asContext } = fakeContext('suspended');
    const player = new WebAudioVoicePlayer(asContext, new AudioBus(asContext), () =>
      Promise.resolve(audio),
    );
    await expect(player.play(clip)).resolves.toBe('skipped');
    expect(sources).toEqual([]);
  });
});

describe('placeholder voice', () => {
  it('has every key for both parents until the recordings land', () => {
    expect(placeholderLibrary.has('anything', 'papa')).toBe(true);
  });

  it('hums 2 to 5 syllables per key, the same every time', () => {
    const counts = ['a', 'greet.welcome', 'room.dapur.enter', 'praise.01', 'x.y'].map(
      syllableCount,
    );
    for (const n of counts) expect(n).toBeGreaterThanOrEqual(2);
    for (const n of counts) expect(n).toBeLessThanOrEqual(5);
    expect(syllableCount('greet.welcome')).toBe(syllableCount('greet.welcome'));
    expect(PLACEHOLDER_PITCH_HZ.mama).toBeGreaterThan(PLACEHOLDER_PITCH_HZ.papa);
  });

  it('builds a clip once per key and speaker, sized by its syllables', async () => {
    const { ctx, asContext } = fakeContext();
    const clips = placeholderClips(asContext);
    const a = await clips(clip);
    const again = await clips(clip);
    const papa = await clips({ ...clip, speaker: 'papa' });
    expect(again).toBe(a);
    expect(papa).not.toBe(a);
    expect(a.offset).toBe(0);
    expect(a.duration).toBeCloseTo(syllableCount(clip.key) * 0.21, 3);
    expect(ctx.createBuffer).toHaveBeenCalledTimes(2);
    const samples = a.buffer.getChannelData(0);
    expect(Math.max(...samples)).toBeGreaterThan(0.1);
    expect(Math.max(...samples)).toBeLessThanOrEqual(0.25);
  });

  it('plays one shared chime for a key nobody recorded', async () => {
    const { ctx, asContext } = fakeContext();
    const clips = placeholderClips(asContext);
    const one = await clips({ ...clip, speaker: null });
    const two = await clips({ key: 'praise.01', kind: 'praise', speaker: null });
    expect(two).toBe(one);
    expect(one.duration).toBeCloseTo(0.64, 3);
    expect(ctx.createBuffer).toHaveBeenCalledOnce();
  });
});

describe('createVoice', () => {
  it('speaks through the placeholder clips and ducks the music while it does', async () => {
    const { sources, gains, asContext } = fakeContext();
    const { logger, ring } = createAppLog('s', false);
    const voice = createVoice(asContext, logger);
    voice.say({ key: 'greet.welcome', kind: 'instruction' });
    await vi.waitFor(() => {
      expect(sources).toHaveLength(1);
    });
    const music = gains[1]?.gain.setTargetAtTime;
    expect(music?.mock.calls[0]?.[0]).toBe(DUCKED_MUSIC_GAIN);
    sources[0]?.onended?.();
    await vi.waitFor(() => {
      expect(music?.mock.calls[1]?.[0]).toBe(1);
    });
    expect(ring.entries().map((e) => e.event)).toEqual(['voice.start', 'voice.end']);
  });
});
