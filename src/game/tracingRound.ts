import { TRACING, type LevelContent } from '../content/tracing';
import { applyOutcome, type BoxChange, type ItemRecord } from '../engine/scheduler/leitner';
import { pickRound, type Slot } from '../engine/scheduler/picker';
import { directionEnforced, type Level } from '../engine/tracing/curriculum';
import { loadGlyph, type Glyph } from '../engine/tracing/glyph';
import type { InputKind, ItemResult } from '../engine/tracing/item';
import {
  effectiveCorridor,
  toleranceFrom,
  type AdaptiveTolerance,
  type ToleranceChange,
} from '../engine/tracing/tolerance';
import type { ProgressStore, Settings, StrokeAttempt } from '../storage';
import { unlockedTracing } from './visits';

export interface RoundItem {
  readonly id: string;
  /** Why the scheduler picked it, for the log. */
  readonly slot: Slot;
  readonly level: Level;
  readonly glyph: Glyph;
  /**
   * Follow completions from earlier rounds. An item starts in Follow mode, which can't fail, and
   * only leaves it after two, so its first successes are exactly those.
   */
  readonly followCompletions: number;
}

export interface ScoredStroke {
  readonly strokeIndex: number;
  readonly points: StrokeAttempt['points'];
  readonly passed: boolean;
  readonly input: InputKind;
}

/** One round of tracing: what she draws, how wide the corridor is, and what is remembered. */
export class TracingRound {
  readonly items: readonly RoundItem[];
  private readonly progress: ProgressStore;
  private readonly session: number;
  private readonly records: Map<string, ItemRecord>;
  private readonly settings: Settings;
  private readonly tolerances: ReadonlyMap<Level, AdaptiveTolerance>;

  private constructor(
    progress: ProgressStore,
    session: number,
    records: Map<string, ItemRecord>,
    settings: Settings,
    tolerances: ReadonlyMap<Level, AdaptiveTolerance>,
    levels: readonly LevelContent[],
  ) {
    this.progress = progress;
    this.session = session;
    this.records = records;
    this.settings = settings;
    this.tolerances = tolerances;
    const open = unlockedTracing({ records, session, settings }, levels);
    this.items = pickRound(open, records, session).map(({ id, slot }) => {
      const level = levels.find((l) => l.glyphs.some((g) => g.id === id));
      const source = level?.glyphs.find((g) => g.id === id);
      if (!level || !source) throw new Error(`no glyph for ${id}`);
      return {
        id,
        slot,
        level: level.level,
        glyph: loadGlyph(source),
        followCompletions: records.get(id)?.successes ?? 0,
      };
    });
  }

  /** Picks the round from her progress (PRD US-TRACE-04). */
  static async load(
    progress: ProgressStore,
    levels: readonly LevelContent[] = TRACING,
  ): Promise<TracingRound> {
    const [records, session, settings, tolerances] = await Promise.all([
      progress.records(),
      progress.session(),
      progress.settings(),
      Promise.all(
        levels.map(async ({ level, glyphs }) => {
          const attempts = await Promise.all(glyphs.map((g) => progress.attempts(g.id)));
          const strokes = attempts
            .flat()
            // A mouse is practice: it never narrows or widens her finger's corridor.
            .filter((a) => a.input === 'touch')
            .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))
            .map((a) => ({ corridor: a.corridor, passed: a.verdict === 'pass' }));
          return [level, toleranceFrom(strokes)] as const;
        }),
      ),
    ]);
    return new TracingRound(progress, session, records, settings, new Map(tolerances), levels);
  }

  /** The corridor for an item now, in glyph heights: adaptive, or the parent's (US-TRACE-06). */
  corridor(item: RoundItem): number {
    return effectiveCorridor(this.tolerance(item).corridor, this.settings.corridorOverride);
  }

  /** Whether drawing the stroke backwards fails it (ARCHITECTURE §4.3). */
  directionEnforced(item: RoundItem): boolean {
    return directionEnforced(item.level);
  }

  /** Keeps one Score mode stroke, and returns the corridor's change if it moved. */
  async strokeScored(
    item: RoundItem,
    stroke: ScoredStroke,
    now: Date,
  ): Promise<ToleranceChange | undefined> {
    const corridor = this.corridor(item);
    const adapts = stroke.input === 'touch' && this.settings.corridorOverride === undefined;
    // Before the write, so the next stroke is judged right even when storage fails.
    const change = adapts ? this.tolerance(item).record(stroke.passed) : undefined;
    await this.progress.addAttempt({
      itemId: item.id,
      strokeIndex: stroke.strokeIndex,
      points: stroke.points,
      verdict: stroke.passed ? 'pass' : 'fail',
      input: stroke.input,
      corridor,
      ts: now.toISOString(),
    });
    return change;
  }

  /** Moves the item through the boxes. One stroke that needed the ball again makes it a miss. */
  async itemDone(item: RoundItem, result: ItemResult): Promise<BoxChange | undefined> {
    const passed = result.strokes.every((s) => !s.fellBack);
    const outcome = passed ? 'success' : 'miss';
    const { record, change } = applyOutcome(
      this.records.get(item.id),
      result.practice ? 'practice' : outcome,
      this.session,
    );
    if (!record || result.practice) return undefined;
    this.records.set(item.id, record);
    await this.progress.saveRecord(item.id, record);
    return change;
  }

  private tolerance(item: RoundItem): AdaptiveTolerance {
    const tolerance = this.tolerances.get(item.level);
    if (!tolerance) throw new Error(`no tolerance for ${item.level}`);
    return tolerance;
  }
}
