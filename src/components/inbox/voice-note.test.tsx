// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { VoiceNote } from './voice-note';

function setup() {
  const view = render(<VoiceNote src="/api/whatsapp/media/1234567890" />);
  const audio = view.container.querySelector('audio')!;
  const state = { currentTime: 0, duration: 20, paused: true, ended: false };
  Object.defineProperties(audio, {
    currentTime: {
      configurable: true,
      get: () => state.currentTime,
      set: (value: number) => {
        state.currentTime = value;
      },
    },
    duration: { configurable: true, get: () => state.duration },
    paused: { configurable: true, get: () => state.paused },
    ended: { configurable: true, get: () => state.ended },
  });
  const play = vi.fn(async () => {
    state.paused = false;
    fireEvent.play(audio);
  });
  const pause = vi.fn(() => {
    state.paused = true;
    fireEvent.pause(audio);
  });
  Object.assign(audio, { play, pause });
  const filled = () =>
    view.container.querySelectorAll('[data-played="true"]').length;
  return { audio, state, play, pause, filled, ...view };
}

afterEach(cleanup);

describe('[MOT-002] a voice note draws a waveform that fills as it plays', () => {
  it('plays and pauses from one button that names what it will do', () => {
    const { play, pause } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Play voice note' }));
    expect(play).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Pause voice note' }));
    expect(pause).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole('button', { name: 'Play voice note' })
    ).toBeTruthy();
  });

  it('fills the bars with the playback position and shows the clock', () => {
    const { audio, state, filled } = setup();
    fireEvent.loadedMetadata(audio);
    expect(filled()).toBe(0);
    expect(screen.getByText('0:20')).toBeTruthy();

    state.currentTime = 10;
    fireEvent.timeUpdate(audio);
    expect(filled()).toBe(16);
    expect(screen.getByText('0:10')).toBeTruthy();
    expect(
      screen
        .getByRole('slider', { name: 'Voice note position' })
        .getAttribute('aria-valuetext')
    ).toBe('0:10 of 0:20');
  });

  it('seeks from the keyboard and never past either end', () => {
    const { audio, state } = setup();
    fireEvent.loadedMetadata(audio);
    const slider = screen.getByRole('slider', { name: 'Voice note position' });
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(state.currentTime).toBe(5);
    fireEvent.keyDown(slider, { key: 'End' });
    expect(state.currentTime).toBe(20);
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(state.currentTime).toBe(20);
    fireEvent.keyDown(slider, { key: 'Home' });
    expect(state.currentTime).toBe(0);
  });

  it('starts a finished clip from the beginning', () => {
    const { state, play } = setup();
    state.currentTime = 20;
    state.ended = true;
    fireEvent.click(screen.getByRole('button', { name: 'Play voice note' }));
    expect(state.currentTime).toBe(0);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('steps through playback speeds', () => {
    const { audio } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Playback speed 1×' }));
    expect(audio.playbackRate).toBe(1.5);
    fireEvent.click(
      screen.getByRole('button', { name: 'Playback speed 1.5×' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Playback speed 2×' }));
    expect(audio.playbackRate).toBe(1);
  });

  it('reads a clip that loaded or failed before the page was interactive', () => {
    const ready = vi
      .spyOn(HTMLMediaElement.prototype, 'readyState', 'get')
      .mockReturnValue(1);
    const length = vi
      .spyOn(HTMLMediaElement.prototype, 'duration', 'get')
      .mockReturnValue(75);
    render(<VoiceNote src="/api/whatsapp/media/1" />);
    expect(screen.getByText('1:15')).toBeTruthy();
    cleanup();
    ready.mockRestore();
    length.mockRestore();

    const error = vi
      .spyOn(HTMLMediaElement.prototype, 'error', 'get')
      .mockReturnValue({ code: 4 } as MediaError);
    render(<VoiceNote src="/api/whatsapp/media/2" />);
    expect(screen.getByText('Audio unavailable')).toBeTruthy();
    error.mockRestore();
  });

  it('says so when the clip cannot be loaded', () => {
    const { audio } = setup();
    fireEvent.error(audio);
    expect(screen.getByText('Audio unavailable')).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Play voice note' })
    ).toBeNull();
  });
});
