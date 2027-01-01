// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

import { AnimatedCounter, formatCount } from './animated-counter';

let now = 0;
let frames: ((time: number) => void)[] = [];

function advance(ms: number) {
  now += ms;
  const due = frames;
  frames = [];
  act(() => due.forEach((frame) => frame(now)));
}

function reduceMotion(reduce: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: reduce && query.includes('prefers-reduced-motion'),
    }))
  );
}

beforeEach(() => {
  now = 0;
  frames = [];
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (frame: (time: number) => void) => {
    frames.push(frame);
    return frames.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = [];
  });
  reduceMotion(false);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('[MOT-004] a figure rolls to its new value instead of jumping', () => {
  it('shows the value at once when it mounts', () => {
    const { container } = render(<AnimatedCounter value={42} />);
    expect(container.textContent).toBe('42');
    expect(frames).toHaveLength(0);
  });

  it('counts up from zero when asked to', () => {
    const { container } = render(
      <AnimatedCounter value={200} duration={1000} fromZero />
    );
    expect(container.textContent).toBe('0');
    advance(500);
    const midway = Number(container.textContent);
    expect(midway).toBeGreaterThan(100);
    expect(midway).toBeLessThan(200);
    advance(500);
    expect(container.textContent).toBe('200');
    expect(frames).toHaveLength(0);
  });

  it('rolls through intermediate values to a changed value', () => {
    const { container, rerender } = render(
      <AnimatedCounter value={100} duration={1000} />
    );
    rerender(<AnimatedCounter value={300} duration={1000} />);
    advance(200);
    const midway = Number(container.textContent);
    expect(midway).toBeGreaterThan(100);
    expect(midway).toBeLessThan(300);
    advance(800);
    expect(container.textContent).toBe('300');
  });

  it('continues from the figure on screen when the value changes mid-roll', () => {
    const { container, rerender } = render(
      <AnimatedCounter value={0} duration={1000} />
    );
    rerender(<AnimatedCounter value={1000} duration={1000} />);
    advance(500);
    const shown = Number(container.textContent);
    expect(shown).toBeGreaterThan(500);

    rerender(<AnimatedCounter value={2000} duration={1000} />);
    advance(1);
    expect(Number(container.textContent)).toBeGreaterThanOrEqual(shown);
    advance(1000);
    expect(container.textContent).toBe('2000');
  });

  it('writes every step through the format it is given', () => {
    const { container, rerender } = render(
      <AnimatedCounter value={1000} format={formatCount} />
    );
    expect(container.textContent).toBe((1000).toLocaleString());
    rerender(<AnimatedCounter value={25000} format={formatCount} />);
    advance(1000);
    expect(container.textContent).toBe((25000).toLocaleString());
  });

  it('goes straight to the new value under reduced motion', () => {
    reduceMotion(true);
    const { container, rerender } = render(
      <AnimatedCounter value={100} duration={1000} />
    );
    rerender(<AnimatedCounter value={900} duration={1000} />);
    advance(16);
    expect(container.textContent).toBe('900');
    expect(frames).toHaveLength(0);
  });

  it('keeps digits the same width so the figure does not shift as it rolls', () => {
    const { container } = render(
      <AnimatedCounter value={7} className="text-white" />
    );
    expect(container.firstElementChild?.className).toBe(
      'tabular-nums text-white'
    );
  });
});
