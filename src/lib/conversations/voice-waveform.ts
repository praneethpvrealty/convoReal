export const VOICE_WAVEFORM_BARS = 32;

const FLOOR = 0.18;

function hash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function generator(seed: number): () => number {
  let state = seed || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Bar heights (0–1) for a voice note's waveform. WhatsApp gives us no
 * amplitude data, so the shape is drawn from the clip's address: the
 * same clip always shows the same bars and two clips in a thread look
 * different. It marks progress; it does not picture the sound.
 */
export function voiceWaveform(
  seed: string,
  bars: number = VOICE_WAVEFORM_BARS
): number[] {
  const count = Math.max(1, Math.floor(bars));
  const next = generator(hash(seed));
  const raw = Array.from({ length: count }, () => next());
  return raw.map((value, index) => {
    const before = raw[index - 1] ?? value;
    const after = raw[index + 1] ?? value;
    const smooth = (before + 3 * value + after) / 5;
    const shaped = Math.min(1, Math.max(0, (smooth - 0.5) * 1.7 + 0.5));
    const edge = Math.min(1, (Math.min(index, count - 1 - index) + 1) / 3);
    const height = FLOOR + (1 - FLOOR) * shaped * (0.5 + 0.5 * edge);
    return Math.round(height * 100) / 100;
  });
}

/** How many leading bars are filled at a playback position of 0–1. */
export function playedBars(progress: number, bars: number): number {
  if (!Number.isFinite(progress) || progress <= 0) return 0;
  return Math.min(bars, Math.round(Math.min(1, progress) * bars));
}

/** Playback position of 0–1; a clip of unknown length is at 0. */
export function voiceProgress(position: number, duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  if (!Number.isFinite(position) || position <= 0) return 0;
  return Math.min(1, position / duration);
}

export function voiceClock(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export const VOICE_SPEEDS = [1, 1.5, 2] as const;

export type VoiceSpeed = (typeof VOICE_SPEEDS)[number];

export const VOICE_SEEK_STEP_SECONDS = 5;

/** The speed after this one; anything off the list goes back to 1×. */
export function nextVoiceSpeed(speed: number): VoiceSpeed {
  const index = VOICE_SPEEDS.indexOf(speed as VoiceSpeed);
  return VOICE_SPEEDS[(index + 1) % VOICE_SPEEDS.length];
}

/** Seconds to seek to, kept inside the clip; 0 when its length is unknown. */
export function voiceSeekTarget(seconds: number, duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  if (!Number.isFinite(seconds)) return 0;
  return Math.min(duration, Math.max(0, seconds));
}
