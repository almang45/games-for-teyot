import { describe, expect, it, vi } from 'vitest';
import {
  instructionSpeaker,
  VoiceQueue,
  type ClipLibrary,
  type PlayOutcome,
  type Speaker,
  type VoiceClip,
  type VoicePlayer,
} from '../../src/engine/audio/voice';

/** A player whose clips end only when the test ends them. */
class FakePlayer implements VoicePlayer {
  readonly played: VoiceClip[] = [];
  #finish: ((outcome: PlayOutcome) => void) | undefined;
  #fail: ((err: Error) => void) | undefined;
  playing = 0;
  maxPlaying = 0;

  play(clip: VoiceClip): Promise<PlayOutcome> {
    this.played.push(clip);
    this.playing += 1;
    this.maxPlaying = Math.max(this.maxPlaying, this.playing);
    return new Promise((resolve, reject) => {
      this.#finish = (outcome) => {
        this.playing -= 1;
        resolve(outcome);
      };
      this.#fail = (err) => {
        this.playing -= 1;
        reject(err);
      };
    });
  }

  stop(): void {
    this.#finish?.('stopped');
  }

  /** Ends the clip playing now and lets the queue start the next one. */
  async end(outcome: PlayOutcome = 'played'): Promise<void> {
    this.#finish?.(outcome);
    await flush();
  }

  async break(err: Error): Promise<void> {
    this.#fail?.(err);
    await flush();
  }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const everything: ClipLibrary = { has: () => true };

function setup(library: ClipLibrary = everything) {
  const player = new FakePlayer();
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const listener = { onstart: vi.fn(), onidle: vi.fn() };
  const voice = new VoiceQueue({ library, player, log, listener });
  const keys = () => player.played.map((c) => c.key);
  const speakers = () => player.played.map((c) => c.speaker);
  return { voice, player, log, listener, keys, speakers };
}

describe('instructionSpeaker (US-VOICE-01)', () => {
  it('follows a fixed narrator everywhere', () => {
    expect(instructionSpeaker('mama', 'kamar-tidur')).toBe('mama');
    expect(instructionSpeaker('papa', 'dapur')).toBe('papa');
  });

  it('splits the rooms for alternate: Mama in the kitchen, Papa in the bedroom', () => {
    expect(instructionSpeaker('alternate', 'dapur')).toBe('mama');
    expect(instructionSpeaker('alternate', 'kamar-tidur')).toBe('papa');
    expect(instructionSpeaker('alternate', 'ruang-keluarga')).toBe('papa');
    expect(instructionSpeaker('alternate', undefined)).toBe('mama');
  });
});

describe('VoiceQueue (US-VOICE-03: one clip at a time)', () => {
  it('plays clips one after another, in order, and never two at once', async () => {
    const { voice, player, keys } = setup();
    voice.say({ key: 'a', kind: 'instruction' });
    voice.say({ key: 'b', kind: 'instruction' });
    voice.say({ key: 'c', kind: 'praise' });
    expect(keys()).toEqual(['a']);
    await player.end();
    expect(keys()).toEqual(['a', 'b']);
    await player.end();
    await player.end();
    expect(keys()).toEqual(['a', 'b', 'c']);
    expect(player.maxPlaying).toBe(1);
  });

  it('drops the praise still waiting when an instruction comes, but not the praise playing', async () => {
    const { voice, player, keys, log } = setup();
    voice.say({ key: 'praise.01', kind: 'praise' });
    voice.say({ key: 'praise.02', kind: 'praise' });
    voice.say({ key: 'praise.03', kind: 'praise' });
    voice.say({ key: 'instr.next', kind: 'instruction' });
    expect(voice.current?.key).toBe('praise.01');
    expect(log.info).toHaveBeenCalledWith('voice.praise_dropped', {
      keys: ['praise.02', 'praise.03'],
      for: 'instr.next',
    });
    await player.end();
    await player.end();
    expect(keys()).toEqual(['praise.01', 'instr.next']);
  });

  it('never drops an instruction for praise', async () => {
    const { voice, player, keys } = setup();
    voice.say({ key: 'instr.a', kind: 'instruction' });
    voice.say({ key: 'instr.b', kind: 'instruction' });
    voice.say({ key: 'praise.01', kind: 'praise' });
    await player.end();
    await player.end();
    expect(keys()).toEqual(['instr.a', 'instr.b', 'praise.01']);
  });

  it('tells the listener when it starts speaking and when it has nothing left', async () => {
    const { voice, player, listener } = setup();
    voice.say({ key: 'a', kind: 'instruction' });
    voice.say({ key: 'b', kind: 'instruction' });
    expect(listener.onstart).toHaveBeenCalledTimes(1);
    await player.end();
    expect(listener.onidle).not.toHaveBeenCalled();
    expect(listener.onstart).toHaveBeenCalledTimes(2);
    await player.end();
    expect(listener.onidle).toHaveBeenCalledOnce();
    expect(voice.current).toBeUndefined();
  });

  it('logs every start and end, with how the clip ended', async () => {
    const { voice, player, log } = setup();
    voice.say({ key: 'greet.welcome', kind: 'instruction' });
    await player.end('skipped');
    expect(log.info).toHaveBeenCalledWith('voice.start', {
      key: 'greet.welcome',
      kind: 'instruction',
      speaker: 'mama',
    });
    expect(log.info).toHaveBeenCalledWith('voice.end', {
      key: 'greet.welcome',
      outcome: 'skipped',
    });
  });

  it('stopAll cuts the clip playing and drops the rest', async () => {
    const { voice, keys, listener } = setup();
    voice.say({ key: 'a', kind: 'instruction' });
    voice.say({ key: 'b', kind: 'instruction' });
    voice.stopAll();
    await flush();
    expect(keys()).toEqual(['a']);
    expect(voice.current).toBeUndefined();
    expect(listener.onidle).toHaveBeenCalledOnce();
    voice.stopAll();
  });

  it('keeps going after a clip fails to play, and logs it', async () => {
    const { voice, player, keys, log } = setup();
    voice.say({ key: 'broken', kind: 'instruction' });
    voice.say({ key: 'next', kind: 'instruction' });
    await player.break(new Error('decode failed'));
    expect(log.error).toHaveBeenCalledWith('voice.play_failed', expect.any(Error), {
      key: 'broken',
    });
    expect(keys()).toEqual(['broken', 'next']);
  });

  it('keeps going when the listener throws', async () => {
    const { voice, player, listener, log, keys } = setup();
    listener.onstart.mockImplementation(() => {
      throw new Error('portrait missing');
    });
    voice.say({ key: 'a', kind: 'instruction' });
    voice.say({ key: 'b', kind: 'instruction' });
    await player.end();
    expect(keys()).toEqual(['a', 'b']);
    expect(log.error).toHaveBeenCalledWith('voice.listener_failed', expect.any(Error), {
      hook: 'onstart',
    });
  });
});

describe('VoiceQueue (US-VOICE-01: narrator, praise, fallbacks)', () => {
  it('narrates with Mama by default, and with the setting once it is read', async () => {
    const { voice, player, speakers } = setup();
    expect(voice.narrator).toBe('mama');
    voice.say({ key: 'a', kind: 'instruction', room: 'dapur' });
    voice.narrator = 'papa';
    voice.say({ key: 'b', kind: 'instruction', room: 'dapur' });
    voice.narrator = 'alternate';
    voice.say({ key: 'c', kind: 'instruction', room: 'kamar-tidur' });
    await player.end();
    await player.end();
    expect(speakers()).toEqual(['mama', 'papa', 'papa']);
  });

  it("mixes Mama's and Papa's praise, whoever narrates", async () => {
    const { voice, player, speakers } = setup();
    voice.narrator = 'papa';
    for (const key of ['praise.01', 'praise.02', 'praise.03']) voice.say({ key, kind: 'praise' });
    await player.end();
    await player.end();
    expect(speakers()).toEqual(['mama', 'papa', 'mama']);
  });

  it("falls back to the other parent's clip, then to the chime, and warns once per gap", async () => {
    const recorded: Record<string, readonly Speaker[]> = { 'room.dapur.enter': ['papa'] };
    const { voice, player, speakers, log } = setup({
      has: (key, speaker) => recorded[key]?.includes(speaker) ?? false,
    });
    voice.say({ key: 'room.dapur.enter', kind: 'instruction' });
    voice.say({ key: 'greet.welcome', kind: 'instruction' });
    voice.say({ key: 'greet.welcome', kind: 'instruction' });
    await player.end();
    await player.end();
    expect(speakers()).toEqual(['papa', null, null]);
    expect(log.warn.mock.calls).toEqual([
      ['voice.clip_missing', { key: 'room.dapur.enter', speaker: 'mama', instead: 'papa' }],
      ['voice.clip_missing', { key: 'greet.welcome', speaker: 'mama', instead: 'chime' }],
    ]);
    expect(log.info).toHaveBeenCalledWith('voice.start', {
      key: 'greet.welcome',
      kind: 'instruction',
      speaker: 'chime',
    });
  });

  it('replays the last instruction, not the praise after it (US-VOICE-02)', async () => {
    const { voice, player, keys } = setup();
    expect(voice.replay()).toBeUndefined();
    voice.say({ key: 'instr.tracing.follow', kind: 'instruction' });
    voice.say({ key: 'praise.01', kind: 'praise' });
    voice.say({ key: 'praise.02', kind: 'praise' });
    await player.end();
    expect(voice.replay()?.key).toBe('instr.tracing.follow');
    await player.end();
    await player.end();
    // The replay is an instruction, so the praise still waiting made way for it.
    expect(keys()).toEqual(['instr.tracing.follow', 'praise.01', 'instr.tracing.follow']);
  });
});

describe('VoiceQueue replay and whenIdle (US-VOICE-02, US-TRACE-03)', () => {
  it('adds nothing while the instruction is still being said or waiting', async () => {
    const { voice, player, keys } = setup();
    voice.say({ key: 'greet', kind: 'instruction' });
    voice.say({ key: 'follow', kind: 'instruction' });
    expect(voice.replay()).toBeUndefined();
    await player.end();
    expect(voice.replay()).toBeUndefined();
    await player.end();
    expect(voice.replay()?.key).toBe('follow');
    expect(voice.replay()).toBeUndefined();
    expect(keys()).toEqual(['greet', 'follow', 'follow']);
  });

  it('settles once the last waiting clip has ended', async () => {
    const { voice, player } = setup();
    await voice.whenIdle();
    voice.say({ key: 'a', kind: 'instruction' });
    voice.say({ key: 'b', kind: 'instruction' });
    const idle = vi.fn();
    void voice.whenIdle().then(idle);
    await player.end();
    expect(idle).not.toHaveBeenCalled();
    await player.end();
    expect(idle).toHaveBeenCalledOnce();
  });

  it('settles when everything is stopped', async () => {
    const { voice } = setup();
    voice.say({ key: 'a', kind: 'instruction' });
    const idle = voice.whenIdle();
    voice.stopAll();
    await expect(idle).resolves.toBeUndefined();
  });
});
