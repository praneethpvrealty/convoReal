import { describe, expect, it } from 'vitest';

import {
  VOICE_SPEEDS,
  VOICE_WAVEFORM_BARS,
  nextVoiceSpeed,
  playedBars,
  voiceClock,
  voiceProgress,
  voiceSeekTarget,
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
  it('steps the speed through 1, 1.5 and 2 times and back, on both surfaces', () => {
    expect(VOICE_SPEEDS).toEqual([1, 1.5, 2]);
    expect(nextVoiceSpeed(1)).toBe(1.5);
    expect(nextVoiceSpeed(1.5)).toBe(2);
    expect(nextVoiceSpeed(2)).toBe(1);
    expect(nextVoiceSpeed(0.75)).toBe(1);
  });

  it('keeps a seek inside the clip and ignores one on a clip of unknown length', () => {
    expect(voiceSeekTarget(6, 8)).toBe(6);
    expect(voiceSeekTarget(-3, 8)).toBe(0);
    expect(voiceSeekTarget(40, 8)).toBe(8);
    expect(voiceSeekTarget(4, 0)).toBe(0);
    expect(voiceSeekTarget(4, Number.NaN)).toBe(0);
    expect(voiceSeekTarget(Number.NaN, 8)).toBe(0);
    expect(voiceSeekTarget(4, Number.POSITIVE_INFINITY)).toBe(0);
  });
});
