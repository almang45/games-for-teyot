import { expect, test, type Page } from '@playwright/test';
import type { Point } from '../../src/engine/tracing/path';
import { collectLog, expectScene, type LoggedEvent } from './helpers';
import {
  pointsOf,
  touch,
  toViewport,
  traceWithFinger,
  traceWithMouse,
  type Touch,
} from './tracing';

const SPIKE_URL = '/?browser=1&spike=tracing';
const ITEMS = {
  vertical: { label: 'Vertical', file: 'stroke.vertical' },
  circle: { label: 'Circle', file: 'stroke.circle' },
  one: { label: 'Digit 1', file: 'digit.1' },
} as const;
type ItemId = keyof typeof ITEMS;
/**
 * Headless Chromium renders WebGL in software, and each input event waits for a frame, so a traced
 * stroke costs seconds there. The spike targets the tablet: touch runs on tablet-chromium and the
 * mouse on laptop-webkit; phone and laptop Chromium add nothing but minutes of CI.
 */
const SPIKE_PROJECTS = new Set(['tablet-chromium', 'laptop-webkit']);

const strokePoints = (item: ItemId, offsetX = 0): Point[] =>
  pointsOf(ITEMS[item].file, 0).map((p) => ({ x: p.x + offsetX, y: p.y }));

/** Opens an item from the debug panel, folds the panel away, and returns its stroke start. */
async function openItem(page: Page, log: LoggedEvent[], item: ItemId): Promise<LoggedEvent> {
  const from = log.length;
  await page.getByRole('button', { name: ITEMS[item].label, exact: true }).click();
  await page.getByRole('button', { name: 'Debug' }).click();
  await expect(page.locator('.spike-panel__body')).toBeHidden();
  const start = (): LoggedEvent | undefined =>
    log.slice(from).find((e) => e.event === 'spike.trace.stroke_start' && e.data.item === item);
  await expect.poll(start).toBeDefined();
  const found = start();
  if (!found) throw new Error(`${item} never started`);
  return found;
}

const events = (log: LoggedEvent[], name: string, from = 0): LoggedEvent[] =>
  log.slice(from).filter((e) => e.event === name);

test.describe('US-TRACE-00 tracing spike', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(!SPIKE_PROJECTS.has(testInfo.project.name), 'the spike runs on tablet and WebKit');
    await page.goto(SPIKE_URL);
    await expectScene(page, 'TracingSpike');
  });

  for (const item of Object.keys(ITEMS) as ItemId[]) {
    test(`US-TRACE-00 traces the ${ITEMS[item].label.toLowerCase()} in Follow mode`, async ({
      page,
      hasTouch,
      browserName,
    }) => {
      const log = collectLog(page);
      const start = await openItem(page, log, item);
      const from = log.length;
      const points = await toViewport(page, start, strokePoints(item));
      if (hasTouch && browserName === 'chromium') {
        await traceWithFinger(await page.context().newCDPSession(page), points, 1);
      } else {
        await traceWithMouse(page, points);
      }
      await expect.poll(() => events(log, 'spike.trace.item_done', from).length).toBe(1);
      const done = events(log, 'spike.trace.stroke_done', from)[0];
      expect(done?.data.item).toBe(item);
      // Every sample that moved the ink reached a frame, so latency was measured.
      expect((done?.data.latency as { count: number } | null)?.count).toBeGreaterThan(0);
    });
  }

  test('US-TRACE-00 a second finger and a resting palm do not draw', async ({
    page,
    hasTouch,
    browserName,
  }) => {
    test.skip(!hasTouch || browserName !== 'chromium', 'needs multi-touch input');
    const log = collectLog(page);
    const cdp = await page.context().newCDPSession(page);
    const start = await openItem(page, log, 'vertical');
    const path = await toViewport(page, start, strokePoints('vertical'));
    const ball = path[0];
    if (!ball) throw new Error('no stroke start');

    // A palm on the ball: its contact (160 px) is wider than the 90 px palm limit.
    const palm: Touch = { id: 9, ...ball, radius: 80 };
    await touch(cdp, 'touchStart', [palm]);
    await expect
      .poll(() => events(log, 'spike.trace.pointer_ignored').map((e) => e.data.reason))
      .toContain('palm');

    // Finger 1 rests on the ball; finger 2 traces the whole stroke, which must not count.
    const resting: Touch = { id: 1, ...ball };
    await touch(cdp, 'touchStart', [palm, resting]);
    const from = log.length;
    await traceWithFinger(cdp, path, 2, [palm, resting]);
    await expect
      .poll(() => events(log, 'spike.trace.pointer_ignored', from).map((e) => e.data.reason))
      .toContain('second-pointer');
    await page.waitForTimeout(200);
    expect(events(log, 'spike.trace.stroke_done', from)).toHaveLength(0);

    // Finger 1, the first touch, draws it, with the palm still down.
    for (const p of path) await touch(cdp, 'touchMove', [palm, { id: 1, ...p }]);
    await touch(cdp, 'touchEnd', []);
    await expect.poll(() => events(log, 'spike.trace.item_done', from).length).toBe(1);
  });

  test('US-TRACE-00 tolerance can be changed live in the debug panel', async ({
    page,
    hasTouch,
    browserName,
  }) => {
    const log = collectLog(page);
    const cdp =
      hasTouch && browserName === 'chromium' ? await page.context().newCDPSession(page) : undefined;
    const trace = async (points: Point[]): Promise<void> => {
      if (cdp) await traceWithFinger(cdp, points, 1);
      else await traceWithMouse(page, points);
    };
    const start = await openItem(page, log, 'vertical');
    // 0.16 H beside the path: outside the default corridor (0.12) and reach (0.15).
    const beside = await toViewport(page, start, strokePoints('vertical', 0.16));
    let from = log.length;
    await trace(beside);
    await expect
      .poll(() => events(log, 'spike.trace.pointer_ignored', from).map((e) => e.data.reason))
      .toContain('out-of-reach');
    expect(events(log, 'spike.trace.stroke_done', from)).toHaveLength(0);

    await page.getByRole('button', { name: 'Debug' }).click();
    await page.locator('input[name="corridor"]').fill('0.2');
    await expect.poll(() => events(log, 'spike.trace.settings').at(-1)?.data.corridor).toBe(0.2);
    await page.getByRole('button', { name: 'Debug' }).click();

    from = log.length;
    await trace(beside);
    await expect.poll(() => events(log, 'spike.trace.item_done', from).length).toBe(1);
    expect(events(log, 'spike.trace.stroke_done', from)[0]?.data.corridor).toBe(0.2);
  });
});
