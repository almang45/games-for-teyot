import { ROOM_IDS, type RoomId } from '../../../contracts/rooms.ts';
import type { Logger } from '../../log';
import type { Settings } from '../../storage/schema';

export type Speaker = 'mama' | 'papa';
export type Narrator = Settings['narrator'];

/** An instruction cancels queued praise, never the reverse (PRD US-VOICE-03). */
export type VoiceKind = 'instruction' | 'praise';

export interface VoiceRequest {
  /** A clip key from the audio script, e.g. `room.dapur.enter` (AUDIO.md §2). */
  readonly key: string;
  readonly kind: VoiceKind;
  /** Where it is said: with the `alternate` narrator, the room picks the parent. */
  readonly room?: RoomId;
}

export interface VoiceClip {
  readonly key: string;
  readonly kind: VoiceKind;
  /** `null` is the soft chime that stands in when neither parent recorded the key. */
  readonly speaker: Speaker | null;
}

/** Which recordings exist, so a missing clip falls back instead of going silent. */
export interface ClipLibrary {
  has(key: string, speaker: Speaker): boolean;
}

/** How a clip finished: `skipped` when the audio is not running, so nothing could be heard. */
export type PlayOutcome = 'played' | 'stopped' | 'skipped';

export interface VoicePlayer {
  /** Plays the clip; settles when it ends, when stop() cuts it short, or at once if skipped. */
  play(clip: VoiceClip): Promise<PlayOutcome>;
  stop(): void;
}

export interface VoiceListener {
  /** A clip starts: music ducks, and in activities the speaker's portrait shows. */
  onstart(clip: VoiceClip): void;
  /** Nothing is left to say. */
  onidle(): void;
}

type VoiceLog = Pick<Logger, 'info' | 'warn' | 'error'>;

const otherParent = (s: Speaker): Speaker => (s === 'mama' ? 'papa' : 'mama');

/**
 * Who gives an instruction. `alternate` splits the rooms between the parents by their order in
 * ROOM_IDS, which gives Mama the kitchen and Papa the bedroom (AUDIO.md §1). Outside a room it's
 * Mama, the default narrator.
 */
export function instructionSpeaker(narrator: Narrator, room: RoomId | undefined): Speaker {
  if (narrator !== 'alternate') return narrator;
  if (room === undefined) return 'mama';
  return ROOM_IDS.indexOf(room) % 2 === 1 ? 'mama' : 'papa';
}

/**
 * The one voice channel (PRD US-VOICE-01/03, ARCHITECTURE §7). Clips play one at a time in the
 * order asked. A new instruction drops the praise still waiting, but never the clip already
 * playing, so a sentence is never cut off. Instructions follow the narrator setting, praise takes
 * turns between Mama and Papa, and a missing clip falls back to the other parent, then the chime.
 */
export class VoiceQueue {
  readonly #library: ClipLibrary;
  readonly #player: VoicePlayer;
  readonly #log: VoiceLog;
  readonly #listener: VoiceListener;
  #narrator: Narrator = 'mama';
  #pending: VoiceClip[] = [];
  #current: VoiceClip | undefined;
  #lastInstruction: VoiceRequest | undefined;
  #nextPraise: Speaker = 'mama';
  readonly #idleWaiters: (() => void)[] = [];
  /** Missing recordings already logged, so a repeated key warns once. */
  readonly #missing = new Set<string>();

  constructor(deps: {
    library: ClipLibrary;
    player: VoicePlayer;
    log: VoiceLog;
    listener: VoiceListener;
  }) {
    this.#library = deps.library;
    this.#player = deps.player;
    this.#log = deps.log;
    this.#listener = deps.listener;
  }

  get narrator(): Narrator {
    return this.#narrator;
  }

  /** From the parent settings; applies to the next instruction asked for. */
  set narrator(narrator: Narrator) {
    this.#narrator = narrator;
  }

  /** The clip playing now, if any. */
  get current(): VoiceClip | undefined {
    return this.#current;
  }

  say(request: VoiceRequest): VoiceClip {
    const clip = this.#resolve(request);
    if (request.kind === 'instruction') {
      this.#lastInstruction = request;
      const praise = this.#pending.filter((c) => c.kind === 'praise');
      if (praise.length > 0) {
        this.#pending = this.#pending.filter((c) => c.kind !== 'praise');
        this.#log.info('voice.praise_dropped', {
          keys: praise.map((c) => c.key),
          for: request.key,
        });
      }
    }
    this.#pending.push(clip);
    this.#next();
    return clip;
  }

  /**
   * Says the last instruction again: Theia tapping the portrait (PRD US-VOICE-02). Nothing is added
   * while it is still being said or waiting, so tapping away doesn't queue it ten times.
   */
  replay(): VoiceClip | undefined {
    const last = this.#lastInstruction;
    if (last === undefined) return undefined;
    if ([this.#current, ...this.#pending].some((c) => c?.key === last.key)) return undefined;
    return this.say(last);
  }

  /** Settles once nothing is being said and nothing waits, so a demo never talks over a hint. */
  whenIdle(): Promise<void> {
    if (!this.#current) return Promise.resolve();
    return new Promise((resolve) => {
      this.#idleWaiters.push(resolve);
    });
  }

  /** Silence: drops everything waiting and cuts the clip playing now. */
  stopAll(): void {
    this.#pending = [];
    if (this.#current) this.#player.stop();
  }

  #resolve(request: VoiceRequest): VoiceClip {
    const wanted =
      request.kind === 'instruction'
        ? instructionSpeaker(this.#narrator, request.room)
        : this.#takePraiseTurn();
    const speaker = [wanted, otherParent(wanted)].find((s) => this.#library.has(request.key, s));
    const tag = `${wanted}:${request.key}`;
    if (speaker !== wanted && !this.#missing.has(tag)) {
      this.#missing.add(tag);
      this.#log.warn('voice.clip_missing', {
        key: request.key,
        speaker: wanted,
        instead: speaker ?? 'chime',
      });
    }
    return { key: request.key, kind: request.kind, speaker: speaker ?? null };
  }

  #takePraiseTurn(): Speaker {
    const turn = this.#nextPraise;
    this.#nextPraise = otherParent(turn);
    return turn;
  }

  #next(): void {
    if (this.#current) return;
    const clip = this.#pending.shift();
    if (!clip) return;
    this.#current = clip;
    this.#log.info('voice.start', {
      key: clip.key,
      kind: clip.kind,
      speaker: clip.speaker ?? 'chime',
    });
    this.#notify('onstart', () => {
      this.#listener.onstart(clip);
    });
    this.#player
      .play(clip)
      .then(
        (outcome) => {
          this.#log.info('voice.end', { key: clip.key, outcome });
        },
        (err: unknown) => {
          // A broken clip must not silence the rest of the queue.
          this.#log.error('voice.play_failed', err, { key: clip.key });
        },
      )
      .finally(() => {
        this.#current = undefined;
        if (this.#pending.length === 0) {
          this.#notify('onidle', () => {
            this.#listener.onidle();
          });
        }
        this.#next();
        // Not when a listener or the next clip has started speaking again.
        if (this.current === undefined)
          for (const resolve of this.#idleWaiters.splice(0)) resolve();
      });
  }

  /** A listener bug is logged, and the queue keeps going. */
  #notify(hook: keyof VoiceListener, call: () => void): void {
    try {
      call();
    } catch (err) {
      this.#log.error('voice.listener_failed', err, { hook });
    }
  }
}
