import type { ClipAudio, ClipSource } from '../engine/audio/playback';
import type { ClipLibrary, Speaker, VoiceClip } from '../engine/audio/voice';

/**
 * Code-generated stand-ins for the voice clips until Mama's and Papa's recordings land (AUDIO.md,
 * AGENTS.md: placeholders unblock logic). Each key hums a few syllables. Mama hums higher than
 * Papa, so a playtest hears who is speaking. The chime is the sound for a key nobody recorded.
 */
export const PLACEHOLDER_PITCH_HZ: Readonly<Record<Speaker, number>> = { mama: 330, papa: 196 };
const SYLLABLE_S = 0.16;
const GAP_S = 0.05;
const LEVEL = 0.25;
/** C5 E5 G5, a friendly major arpeggio, one note every 120 ms. */
const CHIME_HZ = [523.25, 659.25, 783.99];
const CHIME_STEP_S = 0.12;
const CHIME_NOTE_S = 0.4;

/** Every key is "recorded" by both parents until the real library lists what exists. */
export const placeholderLibrary: ClipLibrary = { has: () => true };

/** FNV-1a, so a key always hums the same way. */
function hash(key: string): number {
  let h = 0x811c9dc5;
  for (const ch of key) h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 0x01000193);
  return h >>> 0;
}

/** 2 to 5 syllables, from the key. */
export const syllableCount = (key: string): number => 2 + (hash(key) % 4);

function tone(
  data: Float32Array,
  rate: number,
  at: number,
  seconds: number,
  hz: number,
  shape: (t: number) => number,
): void {
  const from = Math.round(at * rate);
  const length = Math.min(Math.round(seconds * rate), data.length - from);
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    data[from + i] = (data[from + i] ?? 0) + LEVEL * shape(t) * Math.sin(2 * Math.PI * hz * t);
  }
}

function hum(context: BaseAudioContext, key: string, speaker: Speaker): AudioBuffer {
  const count = syllableCount(key);
  const rate = context.sampleRate;
  const buffer = context.createBuffer(1, Math.round(count * (SYLLABLE_S + GAP_S) * rate), rate);
  const data = buffer.getChannelData(0);
  const bits = hash(key);
  for (let i = 0; i < count; i++) {
    // A small rise or fall per syllable, so it sounds like speech rather than a beep.
    const hz = PLACEHOLDER_PITCH_HZ[speaker] * ((bits >> i) & 1 ? 1.12 : 1);
    tone(data, rate, i * (SYLLABLE_S + GAP_S), SYLLABLE_S, hz, (t) =>
      Math.sin((Math.PI * t) / SYLLABLE_S),
    );
  }
  return buffer;
}

function chime(context: BaseAudioContext): AudioBuffer {
  const rate = context.sampleRate;
  const seconds = (CHIME_HZ.length - 1) * CHIME_STEP_S + CHIME_NOTE_S;
  const buffer = context.createBuffer(1, Math.round(seconds * rate), rate);
  const data = buffer.getChannelData(0);
  CHIME_HZ.forEach((hz, i) => {
    tone(data, rate, i * CHIME_STEP_S, CHIME_NOTE_S, hz, (t) => Math.exp(-t / 0.08));
  });
  return buffer;
}

/** The placeholder audio for each clip, built once per key and speaker. */
export function placeholderClips(context: BaseAudioContext): ClipSource {
  const built = new Map<string, ClipAudio>();
  return (clip: VoiceClip) => {
    const id = `${clip.speaker ?? 'chime'}:${clip.speaker ? clip.key : ''}`;
    let audio = built.get(id);
    if (!audio) {
      const buffer = clip.speaker ? hum(context, clip.key, clip.speaker) : chime(context);
      audio = { buffer, offset: 0, duration: buffer.duration };
      built.set(id, audio);
    }
    return Promise.resolve(audio);
  };
}
