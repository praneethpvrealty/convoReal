import { describe, expect, it } from 'vitest';

import {
  VOICE_WAVEFORM_BARS,
  playedBars,
  voiceClock,
  voiceProgress,
  voiceWaveform,
} from './voice-waveform';

describe('[MOT-002] a voice note draws a waveform that fills as it plays', () => {
  it('draws the same bars for the same clip and different bars for another', () => {
    const first = voiceWaveform('/api/whatsapp/media/1234567890');
    expect(first).toHaveLength(VOICE_WAVEFORM_BARS);
    expect(voiceWaveform('/api/whatsapp/media/1234567890')).toEqual(first);
    expect(voiceWaveform('/api/whatsapp/media/1234567891')).not.toEqual(first);
  });

  it('keeps every bar visible and inside the track', () => {
    for (const seed of ['', 'a', 'https://example.com/clip.ogg']) {
      for (const height of voiceWaveform(seed, 40)) {
        expect(height).toBeGreaterThanOrEqual(0.18);
        expect(height).toBeLessThanOrEqual(1);
      }
    }
    expect(voiceWaveform('a', 0)).toHaveLength(1);
  });

  it('fills no bar before playback, every bar at the end and never more', () => {
    expect(playedBars(0, 32)).toBe(0);
    expect(playedBars(0.5, 32)).toBe(16);
    expect(playedBars(1, 32)).toBe(32);
    expect(playedBars(1.4, 32)).toBe(32);
    expect(playedBars(Number.NaN, 32)).toBe(0);
    expect(playedBars(-1, 32)).toBe(0);
  });

  it('reads a clip of unknown or endless length as not started', () => {
    expect(voiceProgress(3, 12)).toBe(0.25);
    expect(voiceProgress(30, 12)).toBe(1);
    expect(voiceProgress(3, 0)).toBe(0);
    expect(voiceProgress(3, Number.POSITIVE_INFINITY)).toBe(0);
    expect(voiceProgress(Number.NaN, 12)).toBe(0);
  });

  it('writes the clock as minutes and two-digit seconds', () => {
    expect(voiceClock(0)).toBe('0:00');
    expect(voiceClock(6.9)).toBe('0:06');
    expect(voiceClock(75)).toBe('1:15');
    expect(voiceClock(Number.POSITIVE_INFINITY)).toBe('0:00');
  });
});
