import type * as Phaser from 'phaser';
import type { VoiceQueue } from '../engine/audio/voice';
import type { Logger } from '../log';
import type { ProgressStore } from '../storage';
import type { PlaySession } from './playSession';

/** Cross-scene dependencies, injected through the game registry instead of module globals. */
export interface GameServices {
  readonly logger: Logger;
  readonly audio: AudioContext;
  readonly progress: ProgressStore;
  /** Her time today: every scene asks it whether to go on (US-SESSION-01). */
  readonly session: PlaySession;
  /** The one voice channel: every spoken clip goes through it (US-VOICE-03). */
  readonly voice: VoiceQueue;
}

const SERVICES_KEY = 'rct.services';

export function provideServices(game: Phaser.Game, services: GameServices): void {
  game.registry.set(SERVICES_KEY, services);
}

export function servicesOf(scene: Phaser.Scene): GameServices {
  const services: unknown = scene.registry.get(SERVICES_KEY);
  if (!isGameServices(services)) {
    throw new Error(`Scene ${scene.scene.key} started before game services were provided`);
  }
  return services;
}

function isGameServices(value: unknown): value is GameServices {
  return (
    typeof value === 'object' &&
    value !== null &&
    'logger' in value &&
    'audio' in value &&
    'progress' in value &&
    'session' in value &&
    'voice' in value
  );
}

/** DOM marker for E2E tests and the parent log; carries no game state. */
export function markActiveScene(key: string): void {
  document.body.dataset.scene = key;
}
