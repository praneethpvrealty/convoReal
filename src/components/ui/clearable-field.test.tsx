// @vitest-environment happy-dom

import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { ClearableInput, splitLayoutClasses } from './clearable-field';
import { Input } from './input';
import { Textarea } from './textarea';

type Field = 'input' | 'textarea' | 'plain';

function Harness({
  field,
  initial = '',
  onValue,
}: {
  field: Field;
  initial?: string;
  onValue?: (value: string) => void;
}) {
  const [value, setValue] = useState(initial);
  const props = {
    'aria-label': 'Title',
    value,
    onChange: (event: { target: { value: string } }) => {
      setValue(event.target.value);
      onValue?.(event.target.value);
    },
  };
  if (field === 'textarea') return <Textarea {...props} />;
  if (field === 'plain') return <ClearableInput {...props} />;
  return <Input {...props} />;
}

const clear = () => screen.queryByRole('button', { name: 'Clear text' });

afterEach(cleanup);

describe('[UIX-057] a form field can be emptied in one tap', () => {
  it.each<Field>(['input', 'textarea', 'plain'])(
    'empties a %s through its own onChange and keeps focus in it',
    (field) => {
      const onValue = vi.fn();
      render(<Harness field={field} onValue={onValue} />);
      const control = screen.getByLabelText<HTMLInputElement>('Title');
      expect(clear()).toBeNull();

      fireEvent.change(control, { target: { value: '2 BHK villa' } });
      fireEvent.click(clear()!);

      expect(onValue).toHaveBeenLastCalledWith('');
      expect(control.value).toBe('');
      expect(screen.getByLabelText('Title')).toBe(control);
      expect(document.activeElement).toBe(control);
      expect(clear()).toBeNull();
    }
  );

  it('offers nothing on a locked, opted-out or picker field', () => {
    const noop = () => {};
    render(
      <>
        <Input value="a" onChange={noop} disabled />
        <Input value="a" onChange={noop} readOnly />
        <Input value="a" onChange={noop} clearable={false} />
        <Input type="date" value="2026-12-24" onChange={noop} />
        <Textarea value="a" onChange={noop} disabled />
      </>
    );
    expect(clear()).toBeNull();
  });

  it('clears a number field and stays out of the tab order', () => {
    const onChange = vi.fn();
    render(<Input type="number" value={0} onChange={onChange} />);
    expect(clear()!.tabIndex).toBe(-1);
    fireEvent.click(clear()!);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("sizes the wrapper with the caller's layout classes only", () => {
    expect(
      splitLayoutClasses('h-9 w-40 flex-1 sm:max-w-xs bg-slate-900 mt-1 pl-9')
    ).toEqual({
      layout: 'w-40 flex-1 sm:max-w-xs mt-1',
      field: 'h-9 bg-slate-900 pl-9',
    });
  });
});
