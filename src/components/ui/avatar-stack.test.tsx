// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AvatarStack } from './avatar-stack';

afterEach(cleanup);

const people = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `p${i}`,
    name: `Buyer ${String.fromCharCode(65 + i)}`,
  }));

describe('[MOT-005] the avatar stack is one button that opens the list', () => {
  it('draws four faces, counts the rest and is named by its label alone', () => {
    const { container } = render(
      <AvatarStack people={people(7)} label="Show all 13" onExpand={() => {}} />
    );

    const button = screen.getByRole('button', { name: 'Show all 13' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(
      container.querySelectorAll('[data-slot="avatar-stack-face"]')
    ).toHaveLength(4);
    expect(
      container.querySelector('[data-slot="avatar-stack-count"]')?.textContent
    ).toBe('+3');
    expect(
      container
        .querySelector('[data-slot="avatar-stack-faces"]')
        ?.getAttribute('aria-hidden')
    ).toBe('true');
    expect(button.textContent).toContain('BA');
    expect(button.textContent).toContain('BD');
    expect(button.textContent).not.toContain('BE');
  });

  it('leaves the count out when every face fits', () => {
    const { container } = render(
      <AvatarStack people={people(2)} label="Show all 8" onExpand={() => {}} />
    );

    expect(
      container.querySelectorAll('[data-slot="avatar-stack-face"]')
    ).toHaveLength(2);
    expect(
      container.querySelector('[data-slot="avatar-stack-count"]')
    ).toBeNull();
  });

  it('calls back once per press and draws nothing for nobody', () => {
    const onExpand = vi.fn();
    const { rerender, container } = render(
      <AvatarStack people={people(3)} label="Show all 9" onExpand={onExpand} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Show all 9' }));
    expect(onExpand).toHaveBeenCalledTimes(1);

    rerender(
      <AvatarStack people={[]} label="Show all 6" onExpand={onExpand} />
    );
    expect(container.querySelector('button')).toBeNull();
  });

  it('stills the lean under reduced motion', () => {
    const { container } = render(
      <AvatarStack people={people(6)} label="Show all 12" onExpand={() => {}} />
    );

    const moving = [
      ...container.querySelectorAll('[data-slot="avatar-stack-face"]'),
      container.querySelector('[data-slot="avatar-stack-count"]'),
    ];
    expect(moving).toHaveLength(5);
    for (const node of moving) {
      expect(node?.className).toContain('motion-reduce:transition-none');
      // The lean itself only exists where motion is welcome.
      expect(node?.className).not.toMatch(/(^|\s)group-hover\/stack:-ml-0\.5/);
    }
    expect(moving[1]?.className).toContain(
      'motion-safe:group-hover/stack:-ml-0.5'
    );
    expect(moving[0]?.className).not.toContain('-ml-1.5');
  });
});
