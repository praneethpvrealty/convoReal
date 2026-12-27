import { describe, expect, it } from 'vitest';

import {
  nextVoiceBar,
  pushVoiceBar,
  restingVoiceBars,
  VOICE_WAVE_REST,
} from './voice-activity';

describe('the listening wave', () => {
  it('[CPL-038] stands taller the louder the voice, and never leaves its box', () => {
    const quiet = nextVoiceBar(0.02, 0, true);
    const talking = nextVoiceBar(0.1, 0, true);
    const loud = nextVoiceBar(0.4, 0, true);
    expect(quiet).toBeLessThan(talking);
    expect(talking).toBeLessThan(loud);
    expect(nextVoiceBar(1, 0)).toBe(1);
    expect(nextVoiceBar(0, 0, true)).toBe(VOICE_WAVE_REST);
  });

  it('[CPL-038] keeps moving while the microphone is open and nobody speaks', () => {
    const ripple = Array.from({ length: 12 }, (_, tick) =>
      nextVoiceBar(0, tick)
    );
    expect(new Set(ripple).size).toBeGreaterThan(6);
    expect(Math.max(...ripple)).toBeLessThan(0.25);
    expect(Math.min(...ripple)).toBeGreaterThanOrEqual(VOICE_WAVE_REST);
    expect(
      new Set(
        Array.from({ length: 12 }, (_, tick) => nextVoiceBar(0, tick, true))
      ).size
    ).toBe(1);
  });

  it('[CPL-038] moves one bar to the left for each new reading', () => {
    const bars = restingVoiceBars(3);
    expect(pushVoiceBar(pushVoiceBar(bars, 0.5), 0.8)).toEqual([
      VOICE_WAVE_REST,
      0.5,
      0.8,
    ]);
  });
});
