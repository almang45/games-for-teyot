import { describe, expect, it } from 'vitest';
import { nameClip, TRACING } from '../../src/content/tracing';
import type { ItemRecord } from '../../src/engine/scheduler/leitner';
import type { ItemResult } from '../../src/engine/tracing/item';
import { toleranceFrom } from '../../src/engine/tracing/tolerance';
import { elementsOf, TRACE_LAYOUT } from '../../src/game/screenElements';
import { TracingRound, type RoundItem } from '../../src/game/tracingRound';
import { DEFAULT_SETTINGS, MemoryProgressStore } from '../../src/storage';

const NOW = new Date('2026-12-24T08:00:00Z');
const seen = (box: ItemRecord['box'], successes: number): ItemRecord => ({
  box,
  waitFromSession: 0,
  lastSeenSession: 0,
  attempts: successes,
  successes,
  sessionMisses: 0,
});
const result = (over: Partial<ItemResult> = {}): ItemResult => ({
  mode: 'follow',
  practice: false,
  strokes: [{ misses: 0, fellBack: false }],
  followCompletions: 1,
  ...over,
});
const firstOf = (round: TracingRound): RoundItem => {
  const [item] = round.items;
  if (!item) throw new Error('empty round');
  return item;
};
const scored = (passed: boolean, input: 'touch' | 'mouse' = 'touch') => ({
  strokeIndex: 0,
  points: [[0.5, 0, 0]] as [number, number, number][],
  passed,
  input,
});

describe('TracingRound (US-TRACE-04)', () => {
  it('starts a new player on the first three strokes', async () => {
    const round = await TracingRound.load(new MemoryProgressStore());
    expect(round.items.map((i) => [i.id, i.level, i.followCompletions])).toEqual([
      ['stroke.vertical', 'T0', 0],
      ['stroke.horizontal', 'T0', 0],
      ['stroke.circle', 'T0', 0],
    ]);
    expect(round.directionEnforced(firstOf(round))).toBe(false);
  });

  it('puts due items first and carries their Follow completions', async () => {
    const progress = new MemoryProgressStore();
    await progress.saveRecord('stroke.circle', seen(1, 2));
    await progress.startSession();
    const round = await TracingRound.load(progress);
    expect(firstOf(round)).toMatchObject({
      id: 'stroke.circle',
      slot: 'due',
      followCompletions: 2,
    });
  });

  it('rejects content with no glyph for a picked item', async () => {
    const levels = TRACING.map((l) => ({ ...l, glyphs: [{ ...l.glyphs[0], strokes: [] }] }));
    await expect(TracingRound.load(new MemoryProgressStore(), levels as never)).rejects.toThrow(
      /no strokes/,
    );
  });
});

describe('TracingRound progress (US-TRACE-03, US-LAPTOP-02)', () => {
  it('stores a finished item as a success, which the next round reads', async () => {
    const progress = new MemoryProgressStore();
    await progress.startSession();
    const round = await TracingRound.load(progress);
    expect(await round.itemDone(firstOf(round), result())).toEqual({ from: 1, to: 2 });
    expect((await progress.records()).get('stroke.vertical')).toMatchObject({
      box: 2,
      successes: 1,
    });
  });

  it('counts an item that needed the ball again as a miss', async () => {
    const progress = new MemoryProgressStore();
    const round = await TracingRound.load(progress);
    await round.itemDone(
      firstOf(round),
      result({ mode: 'score', strokes: [{ misses: 3, fellBack: true }] }),
    );
    expect((await progress.records()).get('stroke.vertical')).toMatchObject({
      attempts: 1,
      successes: 0,
    });
  });

  it('keeps mouse practice out of her progress', async () => {
    const progress = new MemoryProgressStore();
    const round = await TracingRound.load(progress);
    await round.itemDone(firstOf(round), result({ practice: true }));
    expect(await progress.records()).toEqual(new Map());
  });
});

describe('TracingRound tolerance (US-TRACE-06)', () => {
  it('adapts from her strokes, and carries on from the stored ones next time', async () => {
    const progress = new MemoryProgressStore();
    const round = await TracingRound.load(progress);
    const item = firstOf(round);
    expect(round.corridor(item)).toBe(0.12);
    for (let i = 0; i < 9; i++) {
      expect(await round.strokeScored(item, scored(false), NOW)).toBeUndefined();
    }
    await round.strokeScored(item, scored(false, 'mouse'), NOW);
    expect(round.corridor(item)).toBe(0.12);

    const next = await TracingRound.load(progress);
    expect(await next.strokeScored(firstOf(next), scored(false), NOW)).toMatchObject({
      from: 0.12,
      to: 0.13,
    });
    const after = await TracingRound.load(progress);
    expect(after.corridor(firstOf(after))).toBe(0.13);
  });

  it('uses the parent setting instead, and leaves the adaptive value alone', async () => {
    const progress = new MemoryProgressStore();
    await progress.saveSettings({ ...DEFAULT_SETTINGS, corridorOverride: 0.16 });
    const round = await TracingRound.load(progress);
    const item = firstOf(round);
    for (let i = 0; i < 10; i++) {
      expect(await round.strokeScored(item, scored(false), NOW)).toBeUndefined();
    }
    expect(round.corridor(item)).toBe(0.16);
  });

  it('starts the window over after a change', () => {
    const strokes = [
      ...Array.from({ length: 10 }, () => ({ corridor: 0.12, passed: true })),
      { corridor: 0.11, passed: false },
    ];
    expect(toleranceFrom(strokes).state).toEqual({ corridor: 0.11, results: [false] });
    expect(toleranceFrom([]).corridor).toBe(0.12);
  });
});

describe('tracing content and layout', () => {
  it('names strokes by id and digits by the clip counting shares', () => {
    expect(nameClip('stroke.vertical')).toBe('stroke.vertical');
    expect(nameClip('digit.4')).toBe('num.4');
  });

  it('has every element the scene looks up, with a square trace area, on both devices', () => {
    for (const device of ['tablet', 'phone'] as const) {
      const element = elementsOf(TRACE_LAYOUT, device);
      const [, , w, h] = element('trace-area').bounds;
      expect(w).toBe(h);
      for (const key of ['bubu-demo', 'ocica-side', 'progress-dots', 'hud-speaker', 'hud-home']) {
        expect(element(key).key).toBe(key);
      }
    }
    expect(() => elementsOf(TRACE_LAYOUT, 'phone')('nope')).toThrow('SCR-TRACE has no nope');
  });
});
