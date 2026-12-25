import { expect, test, type Page } from '@playwright/test';
import {
  GAME_URL,
  collectLog,
  expectScene,
  pressStart,
  seedValues,
  tapSky,
  type LoggedEvent,
} from './helpers';

const MIN = 60_000;
const LIMIT = 10 * MIN;

const events = (log: readonly LoggedEvent[], name: string): LoggedEvent[] =>
  log.filter((e) => e.event === name);

/** Opens the app as if she had played `playedMs` until `agoMs` ago. */
async function openAfter(
  page: Page,
  state: { playedMs: number; agoMs?: number; ended?: boolean },
  settings: Record<string, unknown> = {},
): Promise<void> {
  await page.goto(GAME_URL);
  await expectScene(page, 'Boot');
  const last = Date.now() - (state.agoMs ?? 0);
  await seedValues(page, {
    settings,
    session: 3,
    play: {
      playedMs: state.playedMs,
      lastPlayedAt: last,
      ...(state.ended ? { endedAt: last } : {}),
    },
  });
  await page.reload();
}

/** A date on which `agoMs` earlier is still the same day, or the cooldown would not apply. */
const nearMidnight = (agoMs: number): boolean =>
  new Date(Date.now() - agoMs).toDateString() !== new Date().toDateString();

test('US-SESSION-01 US-SESSION-02 US-HOUSE-04 dusk falls, bedtime comes, and nothing starts again', async ({
  page,
  hasTouch,
}) => {
  test.skip(nearMidnight(MIN), 'a new day starts a new session');
  const log = collectLog(page);
  await openAfter(page, { playedMs: LIMIT - 6000 });
  await expectScene(page, 'Boot');
  await pressStart(page, hasTouch);
  await expectScene(page, 'House');
  // The rest of the session that was cut short, not a fresh ten minutes.
  expect(events(log, 'session.started').at(-1)?.data).toMatchObject({ resumed: true });
  await expect.poll(() => events(log, 'house.layout').at(-1)?.data.light).toBe(0.42);

  await expectScene(page, 'Bedtime');
  await expect.poll(() => events(log, 'bedtime.asleep').length, { timeout: 15_000 }).toBe(1);
  await expect
    .poll(() => events(log, 'voice.start').some((e) => e.data.key === 'bedtime.01'))
    .toBe(true);

  // Nothing for her to tap, and a new launch is still asleep.
  await pressStart(page, hasTouch);
  await tapSky(page, hasTouch);
  await page.waitForTimeout(4000);
  await expectScene(page, 'Bedtime');
  await page.reload();
  await expectScene(page, 'Bedtime');
  expect(log.filter((e) => e.level === 'error')).toEqual([]);
});

test('US-SESSION-02 half an hour after bedtime the house is awake, on a bright morning', async ({
  page,
  hasTouch,
}) => {
  const log = collectLog(page);
  await openAfter(page, { playedMs: LIMIT, agoMs: 31 * MIN, ended: true });
  await expectScene(page, 'Boot');
  await pressStart(page, hasTouch);
  await expectScene(page, 'House');
  expect(events(log, 'session.started').at(-1)?.data).toMatchObject({ session: 4, resumed: false });
  await expect.poll(() => events(log, 'house.layout').at(-1)?.data.light).toBe(0.08);
});

test('US-SESSION-02 with the cooldown off, Mulai comes back after the ending', async ({
  page,
  hasTouch,
}) => {
  test.skip(nearMidnight(MIN), 'a new day starts a new session');
  const log = collectLog(page);
  await openAfter(page, { playedMs: LIMIT }, { bedtimeCooldown: false });
  await expectScene(page, 'Boot');
  await pressStart(page, hasTouch);
  await expectScene(page, 'Bedtime');
  await expectScene(page, 'Boot');
  await pressStart(page, hasTouch);
  await expectScene(page, 'House');
  expect(events(log, 'session.started').at(-1)?.data).toMatchObject({ session: 4, resumed: false });
  expect(log.filter((e) => e.level === 'error')).toEqual([]);
});
