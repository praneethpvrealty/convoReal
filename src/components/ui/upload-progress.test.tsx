// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook } from '@testing-library/react';

import {
  UploadProgress,
  uploadCountLabel,
  useSettledFlash,
} from './upload-progress';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('[MOT-003] an upload shows how far it has got and finishes on a tick', () => {
  it('reports the fraction done as a progress bar', () => {
    const { getByRole, container } = render(
      <UploadProgress fraction={0.6} label="Uploading 3 of 5" />
    );
    const bar = getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('60');
    expect(bar.getAttribute('aria-label')).toBe('Uploading 3 of 5');
    expect(
      (bar.firstElementChild as HTMLElement).style.getPropertyValue('width')
    ).toBe('60%');
    expect(container.querySelector('svg')).toBeNull();
  });

  it('fills the bar and shows a tick once the upload has finished', () => {
    const { getByRole, container, getByText } = render(
      <UploadProgress fraction={0.4} finished label="2 uploaded" />
    );
    const bar = getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('100');
    expect(
      (bar.firstElementChild as HTMLElement).getAttribute('data-finished')
    ).toBe('true');
    expect(container.querySelector('svg')).not.toBeNull();
    expect(getByText('2 uploaded')).toBeTruthy();
  });

  it('keeps a fraction it cannot read inside the bar', () => {
    const { getByRole, rerender } = render(
      <UploadProgress fraction={Number.NaN} label="Uploading…" />
    );
    expect(getByRole('progressbar').getAttribute('aria-valuenow')).toBe('0');
    rerender(<UploadProgress fraction={4} label="Uploading…" />);
    expect(getByRole('progressbar').getAttribute('aria-valuenow')).toBe('100');
  });

  it('stills the bar and the tick for reduced motion', () => {
    const { getByRole, container } = render(
      <UploadProgress fraction={1} finished label="1 uploaded" />
    );
    expect(getByRole('progressbar').firstElementChild?.className).toContain(
      'motion-reduce:transition-none'
    );
    expect(container.querySelector('.animate-pop-in')?.className).toContain(
      'motion-reduce:animate-none'
    );
  });

  it('counts files while uploading and what landed once done', () => {
    expect(uploadCountLabel(0, 1, false)).toBe('Uploading…');
    expect(uploadCountLabel(2, 5, false)).toBe('Uploading 2 of 5');
    expect(uploadCountLabel(4, 5, true)).toBe('4 uploaded');
  });

  it('holds the finished state briefly, then lets it go', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useSettledFlash(1000));
    expect(result.current.settled).toBe(false);
    act(() => result.current.flash());
    expect(result.current.settled).toBe(true);
    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(result.current.settled).toBe(true);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.settled).toBe(false);
  });

  it('drops the finished state at once when another upload starts', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useSettledFlash(1000));
    act(() => result.current.flash());
    act(() => result.current.reset());
    expect(result.current.settled).toBe(false);
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current.settled).toBe(false);
  });
});
