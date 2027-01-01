// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';

import { SlidingIndicator } from './sliding-indicator';

const BOXES: Record<string, { left: number; width: number }> = {
  board: { left: 0, width: 90 },
  journey: { left: 98, width: 96 },
  records: { left: 202, width: 140 },
};

function Switch({ active }: { active: string | null }) {
  return (
    <div className="relative flex">
      {Object.keys(BOXES).map((id) => (
        <button
          key={id}
          type="button"
          data-sliding-active={id === active}
          ref={(node) => {
            if (!node) return;
            Object.defineProperties(node, {
              offsetLeft: { configurable: true, value: BOXES[id].left },
              offsetTop: { configurable: true, value: 0 },
              offsetWidth: { configurable: true, value: BOXES[id].width },
              offsetHeight: { configurable: true, value: 42 },
            });
          }}
        >
          {id}
        </button>
      ))}
      <SlidingIndicator activeKey={active} />
    </div>
  );
}

const indicator = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[data-slot="sliding-indicator"]')!;

afterEach(cleanup);

describe('[MOT-001] one indicator slides to the selected option', () => {
  it('sits on the selected option and follows a change of selection', () => {
    const { container, rerender } = render(<Switch active="board" />);
    const pill = indicator(container);
    expect(pill.style.getPropertyValue('--sliding-left')).toBe('0px');
    expect(pill.style.getPropertyValue('--sliding-width')).toBe('90px');
    expect(pill.style.opacity).toBe('1');

    rerender(<Switch active="records" />);
    expect(pill.style.getPropertyValue('--sliding-left')).toBe('202px');
    expect(pill.style.getPropertyValue('--sliding-width')).toBe('140px');
    expect(pill.style.getPropertyValue('--sliding-height')).toBe('42px');
  });

  it('lands on the first selection without travelling from the corner', () => {
    const { container, rerender } = render(<Switch active={null} />);
    const pill = indicator(container);
    expect(pill.style.opacity).toBe('0');

    rerender(<Switch active="journey" />);
    expect(pill.style.opacity).toBe('1');
    expect(pill.style.transition).toBe('');
    expect(pill.style.getPropertyValue('--sliding-left')).toBe('98px');
  });

  it('never takes a click or a place in the accessibility tree', () => {
    const { container } = render(<Switch active="board" />);
    const pill = indicator(container);
    expect(pill.getAttribute('aria-hidden')).toBe('true');
    expect(pill.className).toContain('pointer-events-none');
    expect(pill.className).toContain('motion-reduce:transition-none');
  });
});
