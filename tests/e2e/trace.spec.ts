import { expect, test, type CDPSession, type Page } from '@playwright/test';
import type { ScreenLayout } from '../../contracts/screenLayout';
import type { Point } from '../../src/engine/tracing/path';
import layout from '../../design/layouts/scr-trace.json' with { type: 'json' };
import {
  GAME_URL,
  collectLog,
  expectScene,
  pressStart,
  seedValues,
  tapRoom,
  type LoggedEvent,
} from './helpers';
import { pointsOf, toViewport, traceWithFinger, traceWithMouse, type StrokeStart } from './tracing';

const STEP_TIMEOUT = 40_000;
/** As in the spike's spec: software rendering makes a traced stroke slow, so one touch and one mouse. */
const PROJECTS = new Set(['tablet-chromium', 'laptop-webkit']);

const events = (log: readonly LoggedEvent[], name: string): LoggedEvent[] =>
  log.filter((e) => e.event === name);

/** Waits for the `n`th (from 1) `name` event. */
async function nth(log: readonly LoggedEvent[], name: string, n: number): Promise<LoggedEvent> {
  await expect
    .poll(() => events(log, name).length, { timeout: STEP_TIMEOUT, message: `${name} #${n}` })
    .toBeGreaterThanOrEqual(n);
  const found = events(log, name)[n - 1];
  if (!found) throw new Error(`${name} #${n} missing`);
  return found;
}

async function openTracing(page: Page, touch: boolean, log: readonly LoggedEvent[]): Promise<void> {
  await pressStart(page, touch);
  await expectScene(page, 'House');
  await tapRoom(page, touch, log, 'kamar-tidur');
  await expect(page.locator('body')).toHaveAttribute('data-scene', 'Trace', {
    timeout: STEP_TIMEOUT,
  });
}

interface StoredItem {
  readonly id: string;
  readonly box: number;
  readonly successes: number;
}

const storedItems = (page: Page): Promise<StoredItem[]> =>
  page.evaluate(
    () =>
      new Promise<StoredItem[]>((resolve, reject) => {
        const req = indexedDB.open('rumah-cici-theia');
        req.onerror = () => {
          reject(req.error ?? new Error('open failed'));
        };
        req.onsuccess = () => {
          const all = req.result.transaction('items').objectStore('items').getAll();
          all.onsuccess = () => {
            resolve(all.result as StoredItem[]);
            req.result.close();
          };
        };
      }),
  );

/** Two strokes she has followed twice, from the last session: due now, in Score mode. */
const seedFollowed = (page: Page, ids: string[]): Promise<void> =>
  page.evaluate(
    (items) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('rumah-cici-theia');
        req.onerror = () => {
          reject(req.error ?? new Error('open failed'));
        };
        req.onsuccess = () => {
          const tx = req.result.transaction(['items', 'values'], 'readwrite');
          tx.objectStore('values').put(5, 'session');
          for (const id of items) {
            tx.objectStore('items').put({
              id,
              box: 1,
              waitFromSession: 5,
              lastSeenSession: 5,
              attempts: 2,
              successes: 2,
              sessionMisses: 0,
            });
          }
          tx.oncomplete = () => {
            req.result.close();
            resolve();
          };
          tx.onerror = () => {
            reject(tx.error ?? new Error('seed failed'));
          };
        };
      }),
    ids,
  );

/** The pen for this project: Chromium's touch input, or the mouse. */
async function drawer(page: Page, touch: boolean): Promise<(points: Point[]) => Promise<void>> {
  if (!touch) return (points) => traceWithMouse(page, points);
  const cdp: CDPSession = await page.context().newCDPSession(page);
  return (points) => traceWithFinger(cdp, points, 1);
}

test.beforeEach(() => {
  test.skip(!PROJECTS.has(test.info().project.name), 'tracing runs on tablet and WebKit');
  test.setTimeout(150_000);
});

test('US-TRACE-01 US-TRACE-02 US-TRACE-04 a first round: Bubu shows, she follows, and holding home leaves', async ({
  page,
  hasTouch,
}) => {
  const log = collectLog(page);
  await page.goto(GAME_URL);
  await expectScene(page, 'Boot');
  await openTracing(page, hasTouch, log);
  const draw = await drawer(page, hasTouch);

  const round = await nth(log, 'trace.round_start', 1);
  const ids = (round.data.items as { id: string }[]).map((i) => i.id);
  expect(ids).toEqual(['stroke.vertical', 'stroke.horizontal', 'stroke.circle']);
  for (const [i, id] of ids.entries()) {
    const start = await nth(log, 'trace.stroke_start', i + 1);
    // Nothing was tapped: the demo led straight into Follow mode.
    expect(events(log, 'trace.demo')[i]?.data).toEqual({ item: id, stroke: 'all' });
    expect(start.data).toMatchObject({ item: id, mode: 'follow' });
    await draw(await toViewport(page, start, pointsOf(id, 0)));
    const done = await nth(log, 'trace.item_done', i + 1);
    // PRD US-LAPTOP-02: the mouse is practice.
    expect(done.data).toMatchObject({ item: id, practice: !hasTouch });
  }
  await nth(log, 'trace.round_done', 1);
  const stored = await storedItems(page);
  expect(stored.map((s) => s.id).sort()).toEqual(hasTouch ? [...ids].sort() : []);

  // US-SESSION-03: a tap on home does nothing, a held second goes back to her room in the house.
  const { box, frame } = (await nth(log, 'trace.stroke_start', 4)).data as unknown as StrokeStart;
  const elements = (layout as unknown as ScreenLayout).devices.tablet;
  const area = elements.find((e) => e.key === 'trace-area')?.bounds;
  const home = elements.find((e) => e.key === 'hud-home')?.bounds;
  const canvas = await page.locator('canvas').boundingBox();
  if (!area || !home || !canvas) throw new Error('no layout or canvas');
  const k = canvas.width / frame.width;
  await page.mouse.move(
    canvas.x + (box.x - area[0] + home[0] + home[2] / 2) * k,
    canvas.y + (box.y - area[1] + home[1] + home[3] / 2) * k,
  );
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(1500);
  expect(events(log, 'trace.leave')).toEqual([]);
  await page.mouse.down();
  await nth(log, 'trace.leave', 1);
  await page.mouse.up();
  await expectScene(page, 'House');
  await nth(log, 'scene.ready', 4);
  expect(events(log, 'scene.ready').at(-1)?.data.start).toBe('kamar-tidur');

  // Back in the house in the same room: a tap on it opens tracing again.
  await tapRoom(page, hasTouch, log, 'kamar-tidur');
  await expect(page.locator('body')).toHaveAttribute('data-scene', 'Trace', {
    timeout: STEP_TIMEOUT,
  });
  expect(log.filter((e) => e.level === 'error')).toEqual([]);
});

test('US-TRACE-03 the dotted step: a miss replays the demo, three fall back to the ball, a good stroke passes', async ({
  page,
  hasTouch,
}) => {
  test.skip(!hasTouch, 'the mouse always follows');
  const log = collectLog(page);
  await page.goto(GAME_URL);
  await expectScene(page, 'Boot');
  await seedFollowed(page, ['stroke.vertical', 'stroke.horizontal']);
  await openTracing(page, hasTouch, log);
  const draw = await drawer(page, hasTouch);

  // A stroke well beside the line: it misses, and Bubu shows it again after the hint clip.
  const beside = pointsOf('stroke.vertical', 0).map((p) => ({ x: p.x + 0.4, y: p.y }));
  for (let miss = 1; miss <= 3; miss++) {
    const start = await nth(log, 'trace.stroke_start', miss);
    expect(start.data).toMatchObject({ item: 'stroke.vertical', mode: 'score' });
    await draw(await toViewport(page, start, beside));
    expect((await nth(log, 'trace.miss', miss)).data).toEqual({ fallback: miss === 3 });
    expect((await nth(log, 'trace.demo', miss + 1)).data).toEqual({
      item: 'stroke.vertical',
      stroke: 1,
    });
    const hint = `hint.tryagain.0${miss}`;
    const ended = log.findIndex((e) => e.event === 'voice.end' && e.data.key === hint);
    const demo = log.findLastIndex((e) => e.event === 'trace.demo');
    expect(ended).toBeGreaterThanOrEqual(0);
    expect(ended).toBeLessThan(demo);
  }
  const fallback = await nth(log, 'trace.stroke_start', 4);
  expect(fallback.data).toMatchObject({ item: 'stroke.vertical', mode: 'follow' });
  await draw(await toViewport(page, fallback, pointsOf('stroke.vertical', 0)));
  expect((await nth(log, 'trace.item_done', 1)).data).toMatchObject({
    strokes: [{ misses: 3, fellBack: true }],
  });

  const next = await nth(log, 'trace.stroke_start', 5);
  expect(next.data).toMatchObject({ item: 'stroke.horizontal', mode: 'score' });
  await draw(await toViewport(page, next, pointsOf('stroke.horizontal', 0)));
  expect((await nth(log, 'trace.item_done', 2)).data).toMatchObject({
    item: 'stroke.horizontal',
    box: { from: 1, to: 2 },
  });
  expect(log.filter((e) => e.level === 'error')).toEqual([]);
});

test('US-SESSION-01 a round that runs a minute past the limit ends in bedtime', async ({
  page,
  hasTouch,
}) => {
  test.skip(!hasTouch, 'over a minute long, and the input makes no difference');
  const log = collectLog(page);
  await page.goto(GAME_URL);
  await expectScene(page, 'Boot');
  // Fifteen seconds left: time to reach the round, but not to finish it.
  await seedValues(page, {
    settings: { sessionMinutes: 5 },
    play: { playedMs: 5 * 60_000 - 15_000, lastPlayedAt: Date.now() },
  });
  await page.reload();
  await expectScene(page, 'Boot');
  await openTracing(page, hasTouch, log);
  await nth(log, 'session.due', 1);
  // Time is up, and the round she is in goes on.
  await page.waitForTimeout(3000);
  await expectScene(page, 'Trace');
  await expect
    .poll(() => events(log, 'trace.leave')[0]?.data, { timeout: 90_000 })
    .toEqual({ why: 'overtime' });
  await expectScene(page, 'Bedtime');
  expect(log.filter((e) => e.level === 'error')).toEqual([]);
});
