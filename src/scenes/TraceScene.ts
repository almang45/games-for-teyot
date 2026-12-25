import * as Phaser from 'phaser';
import { FRAME } from '../../contracts/screenLayout.ts';
import { nameClip } from '../content/tracing';
import type { VoiceQueue } from '../engine/audio/voice';
import { isPhone } from '../engine/camera/device';
import { FOLLOW_DEFAULTS, FollowStroke } from '../engine/tracing/follow';
import {
  MOUSE_CORRIDOR,
  TracingItem,
  type InputKind,
  type ItemResult,
  type ItemStep,
} from '../engine/tracing/item';
import { pointAt, polyline, type Point } from '../engine/tracing/path';
import { PALM_PX, PointerGate } from '../engine/tracing/pointerGate';
import { resample, SAMPLES, SCORE_DEFAULTS, scoreStroke, smooth } from '../engine/tracing/score';
import { elementsOf, TRACE_LAYOUT } from '../game/screenElements';
import { markActiveScene, servicesOf } from '../game/services';
import { TracingRound, type RoundItem } from '../game/tracingRound';
import { serializeError, type Logger } from '../log';
import { placeholderMotion } from '../placeholder/motion';
import { mixColor, placeholderPalette as pal } from '../placeholder/palette';
import { MemoryProgressStore, type StrokeAttempt } from '../storage';
import { BedtimeScene } from './BedtimeScene';
import { HouseScene } from './HouseScene';
import { bubuView, ocicaView, type ActorView } from './house/actors';
import { homeButton, progressDots, speakerButton } from './trace/hud';
import {
  drawStroke,
  partOf,
  place,
  sparkle,
  strokeLine,
  strokeShape,
  type GlyphBox,
  type StrokeShape,
} from './trace/strokes';

const INK_RADIUS = 0.035;
const BALL_RADIUS = 0.06;
const PAW_RADIUS = 0.05;
const DOT_RADIUS = 0.014;
/** Spacing of the dots in "Titik-titik", in glyph heights. */
const DOT_GAP = 0.07;
const CORRIDOR_COLOR = mixColor(pal.highlight, pal.sky, 0.6);
const UPCOMING_COLOR = mixColor(pal.floor, pal.sky, 0.4);
/** The demo draws this many ms per glyph height, and pauses between strokes. */
const DEMO_MS_PER_HEIGHT = 900;
const DEMO_PAUSE_MS = 250;
/** Design brief: OVL-CELEBRATE takes at most 1.5 s. */
const CELEBRATE_MS = 1200;
/** PRD §7.2: rounds repeat until she has been here 2 minutes, then she goes back to the house. */
const ACTIVITY_MS = 120_000;
/** Score mode takes a touch this far outside the glyph box; the start check judges the rest. */
const TOUCH_MARGIN = 0.15;
/** Clips the audio script numbers `praise.01`… and `hint.tryagain.01`… (AUDIO.md §2). */
const PRAISE_CLIPS = 20;
const HINT_CLIPS = 12;
const INPUT_ENDS = ['pointerup', 'pointercancel', 'lostpointercapture'] as const;

/** The stroke she is drawing now; `done` hands the result to the round's flow. */
type Drawing =
  | { readonly mode: 'follow'; readonly stroke: FollowStroke; readonly done: () => void }
  | {
      readonly mode: 'score';
      points: StrokeAttempt['points'];
      startedAt: number;
      readonly done: (points: StrokeAttempt['points']) => void;
    };

/** One item on screen. */
interface Current {
  readonly item: RoundItem;
  readonly shapes: readonly StrokeShape[];
  stroke: number;
}

/**
 * SCR-TRACE (PRD US-TRACE-01..06): rounds of Lihat, Ikuti and Titik-titik. The order of the steps
 * comes from TracingItem and the items from TracingRound; this scene draws them, reads the finger
 * and waits for the voice. Art is placeholder shapes in the slots of design/layouts/scr-trace.json.
 */
export class TraceScene extends Phaser.Scene {
  static readonly KEY = 'Trace';

  private log!: Logger;
  private voice!: VoiceQueue;
  /** Bumped when the scene ends, so a flow still waiting on a clip stops there. */
  private run = 0;
  private stage!: Phaser.GameObjects.Container;
  private box: GlyphBox = { x: 0, y: 0, size: 1 };
  private guide!: Phaser.GameObjects.Graphics;
  private ink!: Phaser.GameObjects.Graphics;
  private ball!: Phaser.GameObjects.Arc;
  private paw!: Phaser.GameObjects.Arc;
  private bubu!: ActorView;
  private ocica!: ActorView;
  private gate = new PointerGate();
  private drawing: Drawing | undefined;
  /** What drew last: it decides the next item's mode (PRD US-LAPTOP-02). */
  private lastInput: InputKind = 'touch';
  private corridor = 0;
  /** Set by the first way out, so two in one frame don't both count. */
  private leaving = false;
  private praised = 0;
  private hinted = 0;

  constructor() {
    super(TraceScene.KEY);
  }

  create(): void {
    const services = servicesOf(this);
    this.log = services.logger.forScene(TraceScene.KEY);
    this.voice = services.voice;
    this.run += 1;
    this.leaving = false;
    this.gate = new PointerGate();
    this.drawing = undefined;
    this.lastInput = this.input.activePointer.wasTouch ? 'touch' : 'mouse';
    this.cameras.main.setBackgroundColor(pal.sky);

    // The device is fixed for the visit: a resize only centres the frame again.
    const { width, height } = this.scale.displaySize;
    const device = isPhone(width, height) ? 'phone' : 'tablet';
    const element = elementsOf(TRACE_LAYOUT, device);
    const [x, y, w] = element('trace-area').bounds;
    this.box = { x, y, size: w };

    this.stage = this.add.container(0, 0);
    this.guide = this.add.graphics();
    this.ink = this.add.graphics();
    this.ball = this.add
      .circle(0, 0, BALL_RADIUS * w, pal.theia)
      .setStrokeStyle(8, pal.outline)
      .setVisible(false);
    this.paw = this.add
      .circle(0, 0, PAW_RADIUS * w, pal.bubu)
      .setStrokeStyle(6, pal.outline)
      .setVisible(false);
    this.bubu = this.standAt(bubuView(this), element('bubu-demo').bounds);
    this.ocica = this.standAt(ocicaView(this), element('ocica-side').bounds);
    this.stage.add([this.guide, this.ink, this.ball, this.bubu.root, this.ocica.root, this.paw]);
    homeButton(this, this.stage, element('hud-home'), () => {
      this.leave('home');
    });
    speakerButton(this, this.stage, element('hud-speaker'), () => {
      const clip = this.voice.replay();
      this.log.info('trace.replay', { key: clip?.key ?? null });
    });
    this.tweens.add({
      targets: this.ball,
      scale: 1.12,
      duration: 600,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut',
    });

    const unlisten = this.listen();
    // Game.destroy() emits DESTROY without SHUTDOWN.
    let ended = false;
    const end = (): void => {
      if (ended) return;
      ended = true;
      this.run += 1;
      this.drawing = undefined;
      unlisten();
    };
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, end);
    this.events.once(Phaser.Scenes.Events.DESTROY, end);

    this.recentre();
    markActiveScene(TraceScene.KEY);
    this.log.info('scene.ready', { device, input: this.lastInput });
    const dots = element('progress-dots');
    this.play((count) => progressDots(this, this.stage, dots, count)).catch((err: unknown) => {
      // PRD §7.5: never leave her on a dead screen; the house still works.
      this.log.error('trace.failed', err);
      this.leave('failed');
    });
  }

  override update(): void {
    // PRD US-SESSION-01: a round may run a minute past the limit, no longer.
    if (servicesOf(this).session.over) this.leave('overtime');
  }

  /** Rounds until her time here is up, then home. */
  private async play(dotsFor: (count: number) => (done: number) => void): Promise<void> {
    const startedAt = this.time.now;
    const { session } = servicesOf(this);
    let fill: ((done: number) => void) | undefined;
    do {
      const round = await this.still(this.loadRound());
      this.log.info('trace.round_start', {
        items: round.items.map(({ id, slot }) => ({ id, slot })),
      });
      fill ??= dotsFor(round.items.length);
      fill(0);
      for (const [i, item] of round.items.entries()) {
        await this.playItem(round, item);
        fill(i + 1);
      }
      this.log.info('trace.round_done', { items: round.items.length });
      await this.celebrate();
    } while (!session.due && this.time.now - startedAt < ACTIVITY_MS);
    this.leave('done');
  }

  private async loadRound(): Promise<TracingRound> {
    try {
      return await TracingRound.load(servicesOf(this).progress);
    } catch (err) {
      // Unreadable progress must not stop her playing, nor be overwritten: this round is not kept.
      this.log.error('trace.progress_failed', err);
      return TracingRound.load(new MemoryProgressStore());
    }
  }

  private async playItem(round: TracingRound, item: RoundItem): Promise<void> {
    const shapes = item.glyph.strokes.map((line) => strokeShape(line, this.box));
    const current: Current = { item, shapes, stroke: 0 };
    const flow = new TracingItem({
      strokes: shapes.length,
      followCompletions: item.followCompletions,
      input: this.lastInput,
    });
    let mouseDrew = false;
    let told = false;
    this.log.info('trace.item_start', { item: item.id, slot: item.slot, mode: flow.mode });
    let step: ItemStep = flow.step;
    while (step.kind !== 'done') {
      switch (step.kind) {
        case 'demo':
          await this.demo(current, step.stroke);
          step = flow.next({ type: 'demo-done' });
          break;
        case 'draw': {
          current.stroke = step.stroke;
          if (!told) {
            told = true;
            const key = step.mode === 'follow' ? 'instr.tracing.follow' : 'instr.tracing.dots';
            this.say(key);
          }
          const passed =
            step.mode === 'follow'
              ? await this.followStroke(round, current)
              : await this.scoreStroke(round, current);
          mouseDrew ||= this.lastInput === 'mouse';
          step = flow.next({ type: 'stroke-done', passed });
          break;
        }
        case 'miss':
          await this.comfort(step.fallback);
          step = flow.next({ type: 'miss-done' });
          break;
      }
    }
    // A hybrid laptop can switch from finger to mouse halfway: that is practice too.
    await this.finishItem(round, item, {
      ...step.result,
      practice: step.result.practice || mouseDrew,
    });
  }

  private async finishItem(
    round: TracingRound,
    item: RoundItem,
    result: ItemResult,
  ): Promise<void> {
    this.praised = (this.praised % PRAISE_CLIPS) + 1;
    this.voice.say({ key: numbered('praise', this.praised), kind: 'praise', room: 'kamar-tidur' });
    let box: Awaited<ReturnType<TracingRound['itemDone']>>;
    try {
      box = await this.still(round.itemDone(item, result));
    } catch (err) {
      this.log.error('trace.save_failed', err, { item: item.id });
    }
    this.log.info('trace.item_done', {
      item: item.id,
      mode: result.mode,
      practice: result.practice,
      strokes: result.strokes.map((s) => ({ ...s })),
      box: box ? { ...box } : null,
    });
    await this.still(this.voice.whenIdle());
  }

  /** "Lihat": Bubu's paw draws the item, or one stroke again after a miss (US-TRACE-01, -03). */
  private async demo(current: Current, stroke: number | 'all'): Promise<void> {
    const all = stroke === 'all';
    this.log.info('trace.demo', { item: current.item.id, stroke: all ? 'all' : stroke + 1 });
    if (all) {
      this.say('instr.tracing.watch');
      this.say(nameClip(current.item.id));
    }
    this.ball.setVisible(false);
    this.ink.clear();
    const indices = all ? current.shapes.map((_, i) => i) : [stroke];
    this.drawGuide(current, all ? 0 : stroke, 'upcoming');
    for (const i of indices) {
      const shape = current.shapes[i];
      if (!shape) continue;
      this.paw.setVisible(true);
      const { length } = shape.line;
      await this.tween(length * DEMO_MS_PER_HEIGHT, 'Sine.easeInOut', (t) => {
        this.ink.clear();
        // The strokes the paw has finished stay until it is done.
        for (const j of indices) {
          const before = current.shapes[j];
          if (before && j < i) drawStroke(this.ink, before, this.box, INK_RADIUS, pal.bubu);
        }
        const at = place(pointAt(shape.line, t * length), this.box);
        if (t > 0)
          drawStroke(this.ink, partOf(shape, t * length, this.box), this.box, INK_RADIUS, pal.bubu);
        this.paw.setPosition(at.x, at.y);
      });
      await this.still(this.pause(DEMO_PAUSE_MS));
    }
    await this.still(this.voice.whenIdle());
    this.paw.setVisible(false);
    this.ink.clear();
  }

  /** "Ikuti": the ball waits for her finger, so she can stall but never fail (US-TRACE-02). */
  private async followStroke(round: TracingRound, current: Current): Promise<true> {
    const shape = this.beginStroke(round, current, 'follow');
    const stroke = new FollowStroke(shape.line);
    const at = place(stroke.ball, this.box);
    this.ball.setPosition(at.x, at.y).setVisible(true);
    await this.still(
      new Promise<void>((done) => {
        this.drawing = { mode: 'follow', stroke, done };
      }),
    );
    this.drawing = undefined;
    this.ball.setVisible(false);
    this.strokeDone(current, shape);
    return true;
  }

  /** "Titik-titik": she draws freely over the dots, and the lifted stroke is judged (US-TRACE-03). */
  private async scoreStroke(round: TracingRound, current: Current): Promise<boolean> {
    const shape = this.beginStroke(round, current, 'score');
    for (;;) {
      const points = await this.still(
        new Promise<StrokeAttempt['points']>((done) => {
          this.drawing = { mode: 'score', points: [], startedAt: 0, done };
        }),
      );
      this.drawing = undefined;
      const drawn = points.map(([x, y]): Point => ({ x, y }));
      const score = scoreStroke(shape.line, drawn, {
        ...SCORE_DEFAULTS,
        corridor: this.corridor,
        enforceDirection: round.directionEnforced(current.item),
      });
      if (score.failed.includes('too-short')) {
        // A tap is not an attempt, so it never counts against her.
        this.ink.clear();
        continue;
      }
      this.log.info('trace.scored', {
        item: current.item.id,
        stroke: current.stroke + 1,
        ...score,
      });
      await this.keepStroke(round, current, points, score.passed);
      if (score.passed) {
        await this.snap(drawn, shape);
        this.strokeDone(current, shape);
      }
      return score.passed;
    }
  }

  private async keepStroke(
    round: TracingRound,
    current: Current,
    points: StrokeAttempt['points'],
    passed: boolean,
  ): Promise<void> {
    try {
      const change = await this.still(
        round.strokeScored(
          current.item,
          { strokeIndex: current.stroke, points, passed, input: this.lastInput },
          new Date(),
        ),
      );
      if (change) this.log.info('trace.tolerance', { level: current.item.level, ...change });
    } catch (err) {
      this.log.error('trace.save_failed', err, { item: current.item.id });
    }
  }

  private beginStroke(round: TracingRound, current: Current, mode: Drawing['mode']): StrokeShape {
    const shape = current.shapes[current.stroke];
    if (!shape) throw new Error(`${current.item.id} has no stroke ${current.stroke + 1}`);
    this.corridor = round.corridor(current.item);
    this.ink.clear().setAlpha(1);
    this.drawGuide(current, current.stroke, mode);
    this.log.info('trace.stroke_start', {
      item: current.item.id,
      stroke: current.stroke + 1,
      strokes: current.shapes.length,
      mode,
      corridor: this.corridor,
      // In game px, so the E2E tests can map glyph units to the screen.
      box: { x: this.stage.x + this.box.x, y: this.stage.y + this.box.y, size: this.box.size },
      frame: { width: this.scale.width, height: this.scale.height },
    });
    return shape;
  }

  private strokeDone(current: Current, shape: StrokeShape): void {
    this.log.info('trace.stroke_done', { item: current.item.id, stroke: current.stroke + 1 });
    this.ink.clear();
    // Drawn as finished, whatever comes next.
    this.drawGuide(current, current.stroke + 1, 'upcoming');
    const end = shape.vecs.at(-1);
    const colors = { fill: pal.highlight, outline: pal.outline };
    if (end) sparkle(this, end, this.box.size, colors, this.stage);
  }

  /** Her line slides onto the ideal path. */
  private async snap(drawn: readonly Point[], shape: StrokeShape): Promise<void> {
    const from = resample(polyline(smooth(drawn)), SAMPLES);
    const to = resample(shape.line, SAMPLES);
    const { duration, easing } = placeholderMotion['trace.snap'];
    await this.tween(duration, easing, (t) => {
      const points = from.map((p, i): Point => {
        const q = to[i] ?? p;
        return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
      });
      this.ink.clear();
      drawStroke(this.ink, strokeLine(points, this.box), this.box, INK_RADIUS, pal.button);
    });
  }

  /** The ink fades while Ocica comforts her; the demo waits for the hint to end (US-TRACE-03). */
  private async comfort(fallback: boolean): Promise<void> {
    this.log.info('trace.miss', { fallback });
    this.hinted = (this.hinted % HINT_CLIPS) + 1;
    // Praise, not an instruction: replay must still repeat what to do.
    this.voice.say({ key: numbered('hint.tryagain', this.hinted), kind: 'praise' });
    this.hop(this.ocica);
    const { duration, easing } = placeholderMotion['trace.miss-fade'];
    await this.tween(duration, easing, (t) => {
      this.ink.setAlpha(1 - t);
    });
    this.ink.clear().setAlpha(1);
    await this.still(this.voice.whenIdle());
  }

  /** Placeholder for OVL-CELEBRATE. */
  private async celebrate(): Promise<void> {
    this.guide.clear();
    this.hop(this.bubu);
    this.hop(this.ocica);
    const { x, y, size } = this.box;
    const colors = { fill: pal.highlight, outline: pal.outline };
    for (const [fx, fy] of [
      [0.2, 0.3],
      [0.8, 0.3],
      [0.5, 0.6],
    ] as const) {
      const at = new Phaser.Math.Vector2(x + fx * size, y + fy * size);
      sparkle(this, at, size * 2, colors, this.stage);
    }
    await this.still(this.pause(CELEBRATE_MS));
  }

  private leave(why: 'home' | 'done' | 'failed' | 'overtime'): void {
    if (this.leaving) return;
    this.leaving = true;
    this.log.info('trace.leave', { why });
    this.voice.stopAll();
    if (servicesOf(this).session.due) this.scene.start(BedtimeScene.KEY);
    else this.scene.start(HouseScene.KEY, { room: 'kamar-tidur' });
  }

  private say(key: string): void {
    this.voice.say({ key, kind: 'instruction', room: 'kamar-tidur' });
  }

  /** Finished strokes in ink, the current one as its mode's guide, the ones after it faded. */
  private drawGuide(current: Current, active: number, mode: Drawing['mode'] | 'upcoming'): void {
    const g = this.guide.clear();
    const shape = current.shapes[active];
    if (shape && mode === 'follow') drawStroke(g, shape, this.box, this.corridor, CORRIDOR_COLOR);
    current.shapes.forEach((s, i) => {
      if (i < active) drawStroke(g, s, this.box, INK_RADIUS, pal.button);
      else if (i === active && mode === 'follow') {
        drawStroke(g, s, this.box, INK_RADIUS, pal.floor);
      } else if (i === active && mode === 'score') this.drawDots(g, s);
      else drawStroke(g, s, this.box, INK_RADIUS, UPCOMING_COLOR);
    });
  }

  private drawDots(g: Phaser.GameObjects.Graphics, { line }: StrokeShape): void {
    const count = Math.max(2, Math.round(line.length / DOT_GAP) + 1);
    g.fillStyle(pal.outline);
    resample(line, count).forEach((p, i) => {
      const at = place(p, this.box);
      // The first dot is where she starts.
      g.fillCircle(at.x, at.y, (i === 0 ? BALL_RADIUS : DOT_RADIUS) * this.box.size);
    });
  }

  private listen(): () => void {
    const canvas = this.game.canvas;
    const down = (e: PointerEvent): void => {
      this.onDown(canvas, e);
    };
    const move = (e: PointerEvent): void => {
      this.onMove(e);
    };
    const end = (e: PointerEvent): void => {
      this.onEnd(e);
    };
    const resize = (): void => {
      this.recentre();
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    for (const type of INPUT_ENDS) canvas.addEventListener(type, end);
    this.scale.on(Phaser.Scale.Events.RESIZE, resize);
    return () => {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      for (const type of INPUT_ENDS) canvas.removeEventListener(type, end);
      this.scale.off(Phaser.Scale.Events.RESIZE, resize);
    };
  }

  private onDown(canvas: HTMLCanvasElement, e: PointerEvent): void {
    const drawing = this.drawing;
    if (!drawing || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const input: InputKind = e.pointerType === 'mouse' ? 'mouse' : 'touch';
    const p = this.toUnit(e);
    const reach =
      drawing.mode === 'follow'
        ? drawing.stroke.reaches(p, this.followParams(input))
        : nearBox(p, TOUCH_MARGIN);
    const contact = { id: e.pointerId, type: e.pointerType, width: e.width, height: e.height };
    const decision = this.gate.down(contact, reach, PALM_PX);
    if (!decision.accepted) {
      this.log.info('trace.pointer_ignored', {
        reason: decision.reason,
        pointerType: e.pointerType,
      });
      return;
    }
    this.lastInput = input;
    try {
      // Keeps the moves coming when the finger slides off the canvas edge.
      canvas.setPointerCapture(e.pointerId);
    } catch (err) {
      this.log.warn('trace.capture_failed', { error: serializeError(err) });
    }
    if (drawing.mode === 'score') {
      drawing.points = [];
      drawing.startedAt = e.timeStamp;
    }
    this.feed([e]);
  }

  private onMove(e: PointerEvent): void {
    if (!this.gate.owns(e.pointerId)) return;
    // Chrome batches touch moves per frame; the coalesced events hold every sample in between.
    const batch = 'getCoalescedEvents' in e ? e.getCoalescedEvents() : [];
    this.feed(batch.length > 0 ? batch : [e]);
  }

  private onEnd(e: PointerEvent): void {
    if (!this.gate.release(e.pointerId)) return;
    const drawing = this.drawing;
    if (drawing?.mode !== 'score') return;
    if (e.type === 'pointerup') {
      drawing.done(drawing.points);
      return;
    }
    // The system took the touch away (a notification, a gesture): not her miss.
    drawing.points = [];
    this.ink.clear();
  }

  private feed(events: readonly PointerEvent[]): void {
    const drawing = this.drawing;
    if (!drawing) return;
    if (drawing.mode === 'follow') {
      const { stroke } = drawing;
      const params = this.followParams(this.lastInput);
      const moved = events.filter((e) => stroke.feed(this.toUnit(e), params)).length > 0;
      if (!moved) return;
      this.drawFollowInk(stroke);
      if (stroke.done) drawing.done();
      return;
    }
    // The finger that finished the last stroke may still be down: it only draws once it lands anew.
    if (drawing.startedAt === 0) return;
    for (const e of events) {
      const { x, y } = this.toUnit(e);
      drawing.points.push([x, y, Math.max(0, e.timeStamp - drawing.startedAt)]);
    }
    this.ink.clear();
    const line = strokeLine(
      drawing.points.map(([x, y]) => ({ x, y })),
      this.box,
    );
    drawStroke(this.ink, line, this.box, INK_RADIUS, pal.button);
  }

  private drawFollowInk(stroke: FollowStroke): void {
    const shape = strokeShape(stroke.path, this.box);
    this.ink.clear();
    drawStroke(
      this.ink,
      partOf(shape, stroke.progress, this.box),
      this.box,
      INK_RADIUS,
      pal.button,
    );
    const at = place(stroke.ball, this.box);
    this.ball.setPosition(at.x, at.y);
  }

  private followParams(input: InputKind): typeof FOLLOW_DEFAULTS {
    return { ...FOLLOW_DEFAULTS, corridor: input === 'mouse' ? MOUSE_CORRIDOR : this.corridor };
  }

  private toUnit(e: PointerEvent): Point {
    const x = this.scale.transformX(e.pageX) - this.stage.x;
    const y = this.scale.transformY(e.pageY) - this.stage.y;
    return { x: (x - this.box.x) / this.box.size, y: (y - this.box.y) / this.box.size };
  }

  private recentre(): void {
    this.stage.setPosition(
      (this.scale.width - FRAME.width) / 2,
      (this.scale.height - FRAME.height) / 2,
    );
  }

  private standAt(
    actor: ActorView,
    [x, y, w, h]: readonly [number, number, number, number],
  ): ActorView {
    actor.place({
      pos: [x + w / 2, y + h],
      facing: { view: 'fr', flipX: false },
      moving: false,
      travelled: 0,
    });
    // The hub's placeholder bunnies are about 90 px tall.
    actor.root.setScale(h / 90);
    return actor;
  }

  private hop(actor: ActorView): void {
    this.tweens.add({
      targets: actor.root,
      y: actor.root.y - 30,
      duration: 160,
      yoyo: true,
      repeat: 1,
      ease: 'Sine.easeOut',
    });
  }

  private pause(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.time.delayedCall(ms, resolve);
    });
  }

  private tween(duration: number, ease: string, onValue: (t: number) => void): Promise<void> {
    return new Promise((resolve) => {
      this.tweens.addCounter({
        from: 0,
        to: 1,
        duration,
        ease,
        onUpdate: (tween) => {
          onValue(tween.getValue() ?? 0);
        },
        onComplete: () => {
          resolve();
        },
      });
    });
  }

  /** `work`, unless the scene ended meanwhile: then the flow waiting on it never goes on. */
  private async still<T>(work: Promise<T>): Promise<T> {
    const { run } = this;
    try {
      return await work;
    } finally {
      if (run !== this.run) await new Promise<never>(() => undefined);
    }
  }
}

const numbered = (key: string, n: number): string => `${key}.${String(n).padStart(2, '0')}`;

const nearBox = ({ x, y }: Point, margin: number): boolean =>
  Math.min(x, y) >= -margin && Math.max(x, y) <= 1 + margin;
