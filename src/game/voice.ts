import { AudioBus, WebAudioVoicePlayer } from '../engine/audio/playback';
import { VoiceQueue } from '../engine/audio/voice';
import type { Logger } from '../log';
import { placeholderClips, placeholderLibrary } from '../placeholder/voice';

/**
 * The game's voice: the queue on the app's AudioContext, playing into the voice bus and ducking the
 * music while it speaks. Clips are placeholders until the recordings and their audio sprites land.
 */
export function createVoice(context: BaseAudioContext, log: Logger): VoiceQueue {
  const bus = new AudioBus(context);
  return new VoiceQueue({
    library: placeholderLibrary,
    player: new WebAudioVoicePlayer(context, bus, placeholderClips(context)),
    log,
    listener: {
      onstart: () => {
        bus.duck(true);
      },
      onidle: () => {
        bus.duck(false);
      },
    },
  });
}
