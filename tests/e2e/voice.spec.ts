import { expect, test } from '@playwright/test';
import {
  GAME_URL,
  collectLog,
  expectScene,
  pressStart,
  tapRoom,
  type LoggedEvent,
} from './helpers';

const ARRIVAL_TIMEOUT = 40_000;

const voiceEvents = (log: readonly LoggedEvent[]): LoggedEvent[] =>
  log.filter((e) => e.event === 'voice.start' || e.event === 'voice.end');

const started = (log: readonly LoggedEvent[], key: string): LoggedEvent | undefined =>
  log.find((e) => e.event === 'voice.start' && e.data.key === key);

test('US-VOICE-01 Mama greets after Mulai, and the room greets Theia when she arrives', async ({
  page,
  hasTouch,
}) => {
  test.slow();
  const log = collectLog(page);
  await page.goto(GAME_URL);
  await expectScene(page, 'Boot');
  await pressStart(page, hasTouch);
  await expectScene(page, 'House');
  await expect.poll(() => started(log, 'greet.welcome')?.data.speaker).toBe('mama');

  await tapRoom(page, hasTouch, log, 'dapur');
  await expect
    .poll(() => started(log, 'room.dapur.enter')?.data, { timeout: ARRIVAL_TIMEOUT })
    .toEqual({ key: 'room.dapur.enter', kind: 'instruction', speaker: 'mama' });
  await expect
    .poll(() => log.find((e) => e.event === 'voice.end' && e.data.key === 'room.dapur.enter'))
    .toBeDefined();

  // US-VOICE-03: one clip at a time, so every start is followed by its own end before the next.
  const sequence = voiceEvents(log).map((e) => `${e.event}:${String(e.data.key)}`);
  expect(sequence).toEqual([
    'voice.start:greet.welcome',
    'voice.end:greet.welcome',
    'voice.start:room.dapur.enter',
    'voice.end:room.dapur.enter',
  ]);
  expect(log.filter((e) => e.event === 'voice.end').map((e) => e.data.outcome)).toEqual([
    'played',
    'played',
  ]);
  expect(log.filter((e) => e.level === 'error' || e.event === 'voice.clip_missing')).toEqual([]);
});

test('US-VOICE-01 the voice comes back after the browser suspends the audio', async ({
  page,
  hasTouch,
}) => {
  test.slow();
  await page.addInitScript(() => {
    const Native = window.AudioContext;
    window.AudioContext = class extends Native {
      constructor(options?: AudioContextOptions) {
        super(options);
        window.addEventListener('test:suspend-audio', () => void this.suspend());
      }
    };
  });
  const log = collectLog(page);
  await page.goto(GAME_URL);
  await expectScene(page, 'Boot');
  await pressStart(page, hasTouch);
  await expectScene(page, 'House');

  await page.evaluate(() => window.dispatchEvent(new Event('test:suspend-audio')));
  await expect
    .poll(() => log.find((e) => e.event === 'audio.resumed')?.data.audioState)
    .toBe('running');

  await tapRoom(page, hasTouch, log, 'dapur');
  await expect
    .poll(
      () =>
        log.find((e) => e.event === 'voice.end' && e.data.key === 'room.dapur.enter')?.data.outcome,
      { timeout: ARRIVAL_TIMEOUT },
    )
    .toBe('played');
});
