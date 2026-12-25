import * as Phaser from 'phaser';
import { strings } from '../content/strings';
import { keepAudioRunning } from '../engine/audio/resume';
import { unlockAudio } from '../engine/audio/unlock';
import { markActiveScene, servicesOf } from '../game/services';
import type { Logger } from '../log';
import { placeholderFont, placeholderPalette as pal } from '../placeholder/palette';
import { BedtimeScene } from './BedtimeScene';
import { HouseScene } from './HouseScene';

const BUTTON_RADIUS = 170;

/** SCR-BOOT: one big "Mulai" button; its tap is the gesture that unlocks audio (US-AUD-01). */
export class BootScene extends Phaser.Scene {
  static readonly KEY = 'Boot';

  /** Mulai can come back after bedtime; the audio watch from the first one still runs. */
  private keepingAudio = false;

  constructor() {
    super(BootScene.KEY);
  }

  create(): void {
    const { logger, audio, session } = servicesOf(this);
    const log = logger.forScene(BootScene.KEY);
    this.cameras.main.setBackgroundColor(pal.sky);

    const title = this.add
      .text(0, 0, 'Rumah Cici Theia', {
        fontFamily: placeholderFont,
        fontSize: '88px',
        fontStyle: 'bold',
        color: pal.text,
      })
      .setOrigin(0.5);

    const button = this.add
      .circle(0, 0, BUTTON_RADIUS, pal.button)
      .setStrokeStyle(10, pal.outline)
      .setInteractive({ useHandCursor: true });
    const label = this.add
      .text(0, 0, strings.boot.start, {
        fontFamily: placeholderFont,
        fontSize: '96px',
        fontStyle: 'bold',
        color: pal.textOnButton,
      })
      .setOrigin(0.5);

    const layout = (): void => {
      const { centerX, centerY } = this.cameras.main;
      title.setPosition(centerX, centerY - 340);
      button.setPosition(centerX, centerY + 60);
      label.setPosition(centerX, centerY + 60);
    };
    layout();
    this.scale.on(Phaser.Scale.Events.RESIZE, layout);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, layout);
    });

    const pulse = this.tweens.add({
      targets: [button, label],
      scale: 1.06,
      duration: 900,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut',
    });

    let started = false;
    const loaded = session.load().then(() => {
      if (!started && session.asleep) this.scene.start(BedtimeScene.KEY, { asleep: true });
    });
    button.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
      button.setFillStyle(pal.buttonPressed);
    });
    button.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => {
      button.setFillStyle(pal.button);
    });
    button.on(Phaser.Input.Events.GAMEOBJECT_POINTER_UP, () => {
      if (started) return;
      started = true;
      pulse.stop();
      void this.play(loaded, log);
    });

    markActiveScene(BootScene.KEY);
    // Before the tap this must not be 'running'; US-AUD-01's E2E test checks it.
    log.info('scene.ready', { audioState: audio.state });
  }

  /** The Mulai tap. The unlock comes first, before any await, while the tap still counts. */
  private async play(loaded: Promise<void>, log: Logger): Promise<void> {
    const { audio, voice, session } = servicesOf(this);
    const tapAt = performance.now();
    const unlocking = unlockAudio(audio).then(
      ({ attempts }) => {
        log.info('boot.audio_unlocked', {
          latencyMs: Math.round(performance.now() - tapAt),
          audioState: audio.state,
          attempts,
        });
        return true;
      },
      (err: unknown) => {
        // Silent play beats a stuck start screen; the parent log shows why.
        log.error('boot.audio_unlock_failed', err);
        return false;
      },
    );
    await loaded;
    // Tapped before the last session was read: everyone is still asleep.
    const { asleep } = session;
    const [unlocked] = await Promise.all([unlocking, asleep ? undefined : session.begin()]);
    if (!this.keepingAudio) {
      this.keepingAudio = true;
      // Also after a failed unlock, so a later tap can still bring the sound back.
      keepAudioRunning(audio, document, log);
    }
    if (asleep) {
      this.scene.start(BedtimeScene.KEY, { asleep });
      return;
    }
    if (unlocked) {
      try {
        voice.say({ key: 'greet.welcome', kind: 'instruction' });
      } catch (err) {
        log.error('boot.greeting_failed', err);
      }
    }
    this.scene.start(HouseScene.KEY);
  }
}
