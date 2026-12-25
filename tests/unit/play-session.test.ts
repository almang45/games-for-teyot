import { describe, expect, it, vi } from 'vitest';
import {
  COOLDOWN_MS,
  dayProgress,
  DUSK_MS,
  nextSession,
  OVERTIME_MS,
} from '../../src/engine/session/session';
import { lightAt } from '../../src/game/daylight';
import { PlaySession } from '../../src/game/playSession';
import { DEFAULT_SETTINGS, MemoryProgressStore } from '../../src/storage';

const MIN = 60_000;
/** Local noon, so ± 30 minutes stays on the same day in every time zone. */
const NOON = new Date(2026, 11, 24, 12);
const at = (ms: number): Date => new Date(NOON.getTime() + ms);
const ended = { playedMs: 10 * MIN, lastPlayedAt: NOON.getTime(), endedAt: NOON.getTime() };
const cut = { playedMs: 4 * MIN, lastPlayedAt: NOON.getTime() };

describe('nextSession (US-SESSION-02)', () => {
  it.each([
    ['the first launch', undefined, at(0), true, 'new'],
    ['just after bedtime', ended, at(1), true, 'asleep'],
    ['a moment before the cooldown ends', ended, at(COOLDOWN_MS - 1), true, 'asleep'],
    ['30 minutes later', ended, at(COOLDOWN_MS), true, 'new'],
    ['with the cooldown off', ended, at(1), false, 'new'],
    ['a clock set back', ended, at(-1), true, 'new'],
    ['a session cut short', cut, at(5 * MIN), true, 'resume'],
    ['a session cut short, cooldown off', cut, at(5 * MIN), false, 'resume'],
    ['a session cut short long ago', cut, at(COOLDOWN_MS), true, 'new'],
  ] as const)('%s', (_name, last, now, cooldown, expected) => {
    expect(nextSession(last, now, cooldown)).toBe(expected);
  });

  it('a new day starts fresh, even minutes later', () => {
    const late = new Date(2026, 11, 24, 23, 50).getTime();
    const last = { playedMs: 1, lastPlayedAt: late, endedAt: late };
    expect(nextSession(last, new Date(2026, 11, 24, 23, 59), true)).toBe('asleep');
    expect(nextSession(last, new Date(2026, 11, 25, 0, 1), true)).toBe('new');
  });
});

describe('daylight (US-HOUSE-04)', () => {
  it('runs from morning to dusk, which holds for the last 2 minutes', () => {
    expect(dayProgress(0, 10 * MIN)).toBe(0);
    expect(dayProgress(4 * MIN, 10 * MIN)).toBe(0.5);
    expect(dayProgress(10 * MIN - DUSK_MS, 10 * MIN)).toBe(1);
    expect(dayProgress(11 * MIN, 10 * MIN)).toBe(1);
  });

  it('blends the sky looks without a jump, and dusk is the darkest', () => {
    expect(lightAt(0)).toEqual({ color: 0xfff6e5, strength: 0.08 });
    expect(lightAt(1).color).toBe(0x3d3560);
    expect(lightAt(1).strength).toBeCloseTo(0.42);
    const strengths = Array.from({ length: 101 }, (_, i) => lightAt(i / 100).strength);
    strengths.slice(1).forEach((s, i) => {
      expect(Math.abs(s - (strengths[i] ?? 0))).toBeLessThan(0.02);
    });
  });
});

function setup(store = new MemoryProgressStore()) {
  const clock = { now: NOON };
  const log = { info: vi.fn(), error: vi.fn() };
  const session = new PlaySession(store, log, () => clock.now);
  const play = (ms: number): void => {
    for (let left = ms; left > 0; left -= 1000) session.tick(Math.min(1000, left));
  };
  return { store, clock, log, session, play };
}

describe('PlaySession (US-SESSION-01)', () => {
  it('is due at the limit, and over a minute later', async () => {
    const { store, session, play, log } = setup();
    await store.saveSettings({ ...DEFAULT_SETTINGS, sessionMinutes: 5 });
    await session.load();
    play(10 * MIN);
    expect(session.due).toBe(false);
    await session.begin();
    play(5 * MIN - 1);
    expect(session.due).toBe(false);
    session.tick(1);
    expect([session.due, session.over]).toEqual([true, false]);
    play(OVERTIME_MS);
    expect(session.over).toBe(true);
    expect(log.info.mock.calls.filter(([e]) => e === 'session.due')).toHaveLength(1);
  });

  it('does not count time in the background', async () => {
    const { session } = setup();
    await session.load();
    await session.begin();
    session.tick(60 * MIN);
    expect(session.due).toBe(false);
  });

  it('goes on after a restart, with the same session number', async () => {
    const first = setup();
    await first.session.load();
    await first.session.begin();
    first.play(9 * MIN);

    const next = setup(first.store);
    await next.session.load();
    await next.session.begin();
    expect(await first.store.session()).toBe(1);
    next.play(MIN - 1);
    expect(next.session.due).toBe(false);
    next.session.tick(1);
    expect(next.session.due).toBe(true);
  });

  it('sleeps after the ending until the cooldown is over, then starts a new session', async () => {
    const { store, clock, session, play } = setup();
    await session.load();
    await session.begin();
    play(10 * MIN);
    session.end();
    expect(session.due).toBe(false);

    await session.load();
    expect(session.asleep).toBe(true);
    clock.now = at(COOLDOWN_MS);
    expect(session.asleep).toBe(false);
    await session.begin();
    expect(session.due).toBe(false);
    expect(await store.session()).toBe(2);
  });

  it('can start again at once with the cooldown off', async () => {
    const { store, session } = setup();
    await store.saveSettings({ ...DEFAULT_SETTINGS, bedtimeCooldown: false });
    await session.load();
    await session.begin();
    session.end();
    await session.load();
    expect(session.asleep).toBe(false);
  });

  it('still counts her time when storage fails, and logs why', async () => {
    const { store, session, play, log } = setup();
    const broken = (): Promise<never> => Promise.reject(new Error('disk'));
    Object.assign(store, {
      settings: broken,
      playState: broken,
      savePlayState: broken,
      startSession: broken,
    });
    await session.load();
    await session.begin();
    play(10 * MIN);
    expect(session.due).toBe(true);
    const events = new Set(log.error.mock.calls.map(([e]) => e as string));
    expect(events).toEqual(
      new Set(['session.load_failed', 'session.start_failed', 'session.save_failed']),
    );
  });
});
