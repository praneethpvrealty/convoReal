/** How long the microphone stays open for a first word after a tap. */
export const LISTEN_WINDOW_MS = 8000;

export interface VoiceActivityOptions {
  /** Level, 0 to 1, above which a frame counts as speech. */
  threshold?: number;
  speechStartMs?: number;
  silenceEndMs?: number;
  maxSpeechMs?: number;
}

export type VoiceActivitySignal = 'none' | 'speech-start' | 'speech-end';

export const VOICE_ACTIVITY_DEFAULTS = {
  threshold: 0.035,
  speechStartMs: 160,
  silenceEndMs: 1300,
  maxSpeechMs: 20_000,
} as const;

export function createVoiceActivity(options: VoiceActivityOptions = {}): {
  push: (level: number, at: number) => VoiceActivitySignal;
  speaking: () => boolean;
  reset: () => void;
} {
  const config = { ...VOICE_ACTIVITY_DEFAULTS, ...options };
  let loudSince: number | null = null;
  let quietSince: number | null = null;
  let speechStartedAt: number | null = null;

  const reset = () => {
    loudSince = null;
    quietSince = null;
    speechStartedAt = null;
  };

  return {
    speaking: () => speechStartedAt != null,
    reset,
    push: (level, at) => {
      const loud = level >= config.threshold;
      if (speechStartedAt == null) {
        if (!loud) {
          loudSince = null;
          return 'none';
        }
        loudSince ??= at;
        if (at - loudSince < config.speechStartMs) return 'none';
        speechStartedAt = loudSince;
        quietSince = null;
        return 'speech-start';
      }
      if (at - speechStartedAt >= config.maxSpeechMs) {
        reset();
        return 'speech-end';
      }
      if (loud) {
        quietSince = null;
        return 'none';
      }
      quietSince ??= at;
      if (at - quietSince < config.silenceEndMs) return 'none';
      reset();
      return 'speech-end';
    },
  };
}

export function audioLevel(samples: ArrayLike<number>): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const centred = (samples[index] - 128) / 128;
    sum += centred * centred;
  }
  return Math.sqrt(sum / samples.length);
}
