import { dayProgress, nextSession, OVERTIME_MS, type PlayState } from '../engine/session/session';
import type { Logger } from '../log';
import { DEFAULT_SETTINGS, type ProgressStore, type Settings } from '../storage';

const MINUTE_MS = 60_000;
/** A longer gap between frames is the app in the background or a stall, not play. */
const MAX_TICK_MS = 1_000;
/** Closing the app loses at most this much of the count. */
const SAVE_EVERY_MS = 5_000;

type SessionStore = Pick<
  ProgressStore,
  'settings' | 'playState' | 'savePlayState' | 'startSession'
>;

/**
 * Her time in the game (PRD US-SESSION-01/02): counts play from Mulai to the bedtime ending, and
 * decides whether the next launch may play. Storage trouble is logged and never stops the clock.
 */
export class PlaySession {
  readonly #store: SessionStore;
  readonly #log: Pick<Logger, 'info' | 'error'>;
  readonly #now: () => Date;
  #settings: Settings = DEFAULT_SETTINGS;
  #last: PlayState | undefined;
  #running = false;
  #playedMs = 0;
  #savedMs = 0;
  #dueLogged = false;

  constructor(
    store: SessionStore,
    log: Pick<Logger, 'info' | 'error'>,
    now: () => Date = () => new Date(),
  ) {
    this.#store = store;
    this.#log = log;
    this.#now = now;
  }

  /** Reads the parent's settings and the last session; call it before `asleep` and `begin`. */
  async load(): Promise<void> {
    const [settings, last] = await Promise.allSettled([
      this.#store.settings(),
      this.#store.playState(),
    ]);
    for (const read of [settings, last]) {
      if (read.status === 'rejected') this.#log.error('session.load_failed', read.reason);
    }
    this.#settings = settings.status === 'fulfilled' ? settings.value : DEFAULT_SETTINGS;
    this.#last = last.status === 'fulfilled' ? last.value : undefined;
  }

  /** Everyone is still asleep after the last bedtime ending: nothing to play yet. */
  get asleep(): boolean {
    return this.#next() === 'asleep';
  }

  /** The Mulai tap: a new session, or the rest of one that was cut short. */
  async begin(): Promise<void> {
    const resumed = this.#next() === 'resume';
    this.#playedMs = resumed ? (this.#last?.playedMs ?? 0) : 0;
    this.#dueLogged = false;
    this.#running = true;
    this.#save();
    try {
      // The scheduler counts sessions, so one that goes on keeps its number.
      const session = resumed ? null : await this.#store.startSession();
      this.#log.info('session.started', { session, resumed, playedMs: Math.round(this.#playedMs) });
    } catch (err) {
      this.#log.error('session.start_failed', err);
    }
  }

  /** Called every frame with the time since the last one. */
  tick(ms: number): void {
    if (!this.#running) return;
    this.#playedMs += Math.min(ms, MAX_TICK_MS);
    if (this.#playedMs - this.#savedMs >= SAVE_EVERY_MS) this.#save();
    if (this.due && !this.#dueLogged) {
      this.#dueLogged = true;
      this.#log.info('session.due', { minutes: this.#settings.sessionMinutes });
    }
  }

  /** Time is up: no new round, and the house goes to bed. */
  get due(): boolean {
    return this.#running && this.#playedMs >= this.#limitMs;
  }

  /** The round being played has used up its extra minute too. */
  get over(): boolean {
    return this.#running && this.#playedMs >= this.#limitMs + OVERTIME_MS;
  }

  /** 0 in the morning, 1 at dusk. */
  get day(): number {
    return dayProgress(this.#playedMs, this.#limitMs);
  }

  /** The bedtime ending begins. */
  end(): void {
    this.#running = false;
    this.#log.info('session.ended', { playedMs: Math.round(this.#playedMs) });
    this.#save(this.#now().getTime());
  }

  get #limitMs(): number {
    return this.#settings.sessionMinutes * MINUTE_MS;
  }

  #next(): ReturnType<typeof nextSession> {
    return nextSession(this.#last, this.#now(), this.#settings.bedtimeCooldown);
  }

  #save(endedAt?: number): void {
    this.#savedMs = this.#playedMs;
    this.#last = { playedMs: this.#playedMs, lastPlayedAt: this.#now().getTime(), endedAt };
    this.#store.savePlayState(this.#last).catch((err: unknown) => {
      this.#log.error('session.save_failed', err);
    });
  }
}
