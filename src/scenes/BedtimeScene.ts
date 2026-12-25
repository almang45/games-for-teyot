import * as Phaser from 'phaser';
import { FRAME } from '../../contracts/screenLayout.ts';
import { markActiveScene, servicesOf } from '../game/services';
import type { Logger } from '../log';
import { placeholderMotion } from '../placeholder/motion';
import { mixColor, placeholderPalette as pal } from '../placeholder/palette';
import { bubuView, ocicaView, theiaView, type ActorView } from './house/actors';

/** BootScene.KEY, spelled out: importing it would make the scenes import each other. */
const BOOT_KEY = 'Boot';
/** How long she sees everyone asleep before Mulai returns, with the cooldown off. */
const REST_MS = 3000;
const TWINKLE_MS = 3600;

const FLOOR_Y = 900;
const PILLOW_X = 660;
const STARS = [
  [180, 160],
  [420, 300],
  [700, 130],
  [980, 260],
  [1240, 120],
  [1780, 380],
] as const;
/** Where each one stands before bed, and how far down the bed they lie. */
const SLEEPERS = [
  { view: theiaView, scale: 2.2, from: 420, bed: [PILLOW_X, 760] },
  { view: bubuView, scale: 2, from: 260, bed: [PILLOW_X + 20, 640] },
  { view: ocicaView, scale: 2, from: 120, bed: [PILLOW_X + 20, 900] },
] as const;

/**
 * SCR-BEDTIME (PRD US-SESSION-02): the lights dim, everyone gets into bed, the stars come out and
 * the narrator says goodnight. Then it idles with nothing to tap. Placeholder art and positions
 * until design/ has this screen.
 */
export class BedtimeScene extends Phaser.Scene {
  static readonly KEY = 'Bedtime';

  private log!: Logger;
  private night!: Phaser.GameObjects.Container;
  private sleepers: { actor: ActorView; from: number; bed: readonly [number, number] }[] = [];

  constructor() {
    super(BedtimeScene.KEY);
  }

  /** `asleep`: a launch during the cooldown, so the ending already played. */
  create(data: { readonly asleep?: boolean } = {}): void {
    const { logger, session, voice } = servicesOf(this);
    this.log = logger.forScene(BedtimeScene.KEY);
    const asleep = data.asleep === true;
    if (!asleep) session.end();

    const stage = this.add.container(0, 0);
    this.drawBed(stage);
    const recentre = (): void => {
      stage.setPosition(
        (this.scale.width - FRAME.width) / 2,
        (this.scale.height - FRAME.height) / 2,
      );
    };
    recentre();
    this.scale.on(Phaser.Scale.Events.RESIZE, recentre);

    let ended = false;
    const onVisible = (): void => {
      if (document.visibilityState !== 'visible') return;
      this.wake(() => ended).catch((err: unknown) => {
        this.log.error('bedtime.wake_failed', err);
      });
    };
    document.addEventListener('visibilitychange', onVisible);
    const end = (): void => {
      ended = true;
      this.scale.off(Phaser.Scale.Events.RESIZE, recentre);
      document.removeEventListener('visibilitychange', onVisible);
    };
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, end);
    // Game.destroy() emits DESTROY without SHUTDOWN.
    this.events.once(Phaser.Scenes.Events.DESTROY, end);

    markActiveScene(BedtimeScene.KEY);
    this.log.info('scene.ready', { asleep });
    if (asleep) {
      this.pose(1);
      this.twinkle();
      return;
    }
    voice.say({ key: 'bedtime.01', kind: 'instruction', room: 'kamar-tidur' });
    this.pose(0);
    this.tweens.addCounter({
      from: 0,
      to: 1,
      duration: placeholderMotion.bedtime.duration,
      ease: placeholderMotion.bedtime.easing,
      onUpdate: (tween) => {
        this.pose(tween.getValue() ?? 0);
      },
      onComplete: () => {
        this.log.info('bedtime.asleep');
        this.twinkle();
        this.time.delayedCall(REST_MS, onVisible);
      },
    });
  }

  /** Coming back to the app counts as a launch: Mulai returns once the cooldown allows it. */
  private async wake(ended: () => boolean): Promise<void> {
    const { session, voice } = servicesOf(this);
    await voice.whenIdle();
    await session.load();
    if (ended() || session.asleep) return;
    this.log.info('bedtime.wake');
    this.scene.start(BOOT_KEY);
  }

  private drawBed(stage: Phaser.GameObjects.Container): void {
    const moon = this.add.circle(1560, 220, 90, pal.highlight);
    const stars = STARS.map(([x, y]) => this.add.star(x, y, 5, 8, 20, pal.highlight));
    this.night = this.add.container(0, 0, [moon, ...stars]);
    const bed = this.add
      .rectangle(960, 760, 900, 420, pal.wallRight)
      .setStrokeStyle(8, pal.outline);
    const pillow = this.add
      .rectangle(PILLOW_X - 40, 760, 180, 360, pal.ocica)
      .setStrokeStyle(6, pal.outline);
    this.sleepers = SLEEPERS.map(({ view, scale, from, bed: spot }) => {
      const actor = view(this);
      actor.root.setScale(scale);
      return { actor, from, bed: spot };
    });
    const blanket = this.add
      .rectangle(1090, 760, 640, 420, pal.wallLeft)
      .setStrokeStyle(8, pal.outline);
    stage.add([this.night, bed, pillow, ...this.sleepers.map((s) => s.actor.root), blanket]);
  }

  /** The ending at `t` (0..1): the first third dims the lights, then bed, then the stars. */
  private pose(t: number): void {
    const [dim, lie, stars] = [t * 3, t * 3 - 1, t * 3 - 2].map((v) => Phaser.Math.Clamp(v, 0, 1));
    this.cameras.main.setBackgroundColor(mixColor(pal.night, pal.sky, dim ?? 1));
    this.night.setAlpha(stars ?? 1);
    const into = lie ?? 1;
    for (const { actor, from, bed } of this.sleepers) {
      // Lying down, the head points at the pillow and the feet under the blanket.
      const [x, y] = [bed[0] + 90, bed[1]];
      actor.place({
        pos: [from + (x - from) * into, FLOOR_Y + (y - FLOOR_Y) * into],
        facing: { view: 'fr', flipX: false },
        moving: false,
        travelled: 0,
      });
      actor.root.setRotation((-Math.PI / 2) * into);
    }
  }

  private twinkle(): void {
    this.tweens.add({
      targets: this.night,
      alpha: 0.6,
      duration: TWINKLE_MS,
      ease: 'Sine.easeInOut',
      yoyo: true,
      repeat: -1,
    });
  }
}
