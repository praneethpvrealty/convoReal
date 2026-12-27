// @vitest-environment happy-dom

import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { ClearInputButton } from './clear-input-button';

function Harness() {
  const [value, setValue] = useState('');
  return (
    <div>
      <input
        aria-label="Search"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <ClearInputButton value={value} onClear={() => setValue('')} />
    </div>
  );
}

afterEach(cleanup);

describe('[UIX-057] a search field can be emptied in one tap', () => {
  it('appears only while the field holds text and empties it', () => {
    render(<Harness />);
    const input = screen.getByLabelText<HTMLInputElement>('Search');
    expect(screen.queryByRole('button')).toBeNull();

    fireEvent.change(input, { target: { value: 'Bhanu' } });
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));

    expect(input.value).toBe('');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('does not take focus away from the field', () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('Search'), {
      target: { value: 'Bhanu' },
    });
    expect(fireEvent.mouseDown(screen.getByRole('button'))).toBe(false);
  });
});
