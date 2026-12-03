import type { PlayOutcome, VoiceClip, VoicePlayer } from './voice';

/** Music sits at −12 dB while a voice clip plays (ARCHITECTURE §7). */
export const DUCKED_MUSIC_GAIN = 10 ** (-12 / 20);
/** Time constant of the duck and its release, in s: quick, but without a click. */
const DUCK_TIME_CONSTANT_S = 0.08;

/**
 * The voice and music buses. Voice clips play into `voice`, the music loop into `music`, and only
 * the music ducks.
 */
export class AudioBus {
  readonly voice: GainNode;
  readonly music: GainNode;
  readonly #context: BaseAudioContext;

  constructor(context: BaseAudioContext) {
    this.#context = context;
    this.voice = context.createGain();
    this.voice.connect(context.destination);
    this.music = context.createGain();
    this.music.connect(context.destination);
  }

  duck(ducked: boolean): void {
    this.music.gain.setTargetAtTime(
      ducked ? DUCKED_MUSIC_GAIN : 1,
      this.#context.currentTime,
      DUCK_TIME_CONSTANT_S,
    );
  }
}

/** A clip's audio: a slice of a decoded buffer, since a room's clips share one audio sprite. */
export interface ClipAudio {
  readonly buffer: AudioBuffer;
  /** Start and length in the buffer, in s. */
  readonly offset: number;
  readonly duration: number;
}

export type ClipSource = (clip: VoiceClip) => Promise<ClipAudio>;

/** Plays voice clips into the voice bus, one buffer source per clip. */
export class WebAudioVoicePlayer implements VoicePlayer {
  readonly #context: BaseAudioContext;
  readonly #bus: AudioBus;
  readonly #clips: ClipSource;
  #source: AudioBufferSourceNode | undefined;
  /** Bumped by stop(), so a clip still loading when it is stopped never starts. */
  #generation = 0;

  constructor(context: BaseAudioContext, bus: AudioBus, clips: ClipSource) {
    this.#context = context;
    this.#bus = bus;
    this.#clips = clips;
  }

  async play(clip: VoiceClip): Promise<PlayOutcome> {
    const generation = this.#generation;
    const audio = await this.#clips(clip);
    if (generation !== this.#generation) return 'stopped';
    // A suspended context never ends a source, which would hold the queue forever.
    if (this.#context.state !== 'running') return 'skipped';
    return new Promise((resolve) => {
      const source = this.#context.createBufferSource();
      source.buffer = audio.buffer;
      source.connect(this.#bus.voice);
      source.onended = () => {
        source.disconnect();
        const stopped = generation !== this.#generation;
        if (this.#source === source) this.#source = undefined;
        resolve(stopped ? 'stopped' : 'played');
      };
      this.#source = source;
      source.start(0, audio.offset, audio.duration);
    });
  }

  stop(): void {
    this.#generation += 1;
    this.#source?.stop();
  }
}
