// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ReviewFeedback } from '@/lib/whatsapp/inbound/transcripts/review-feedback';
import { BubbleFeedback } from './bubble-feedback';

afterEach(cleanup);

const other: ReviewFeedback = { action: 'add', message_index: 0, text: 'Hi' };

function setup(
  over: Partial<Parameters<typeof BubbleFeedback>[0]> = {},
  saved = true
) {
  const onSave = vi.fn(async () => saved);
  render(
    <BubbleFeedback
      index={2}
      sender="bot"
      text="We are the brokerage"
      feedback={[other]}
      busy={false}
      onSave={onSave}
      {...over}
    />
  );
  return onSave;
}
const box = () => screen.getByRole('textbox') as HTMLTextAreaElement;
const press = (name: RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }));

describe('[CNV-006] feedback on one message', () => {
  it('starts a change from what the bot said and sends only that change', async () => {
    const onSave = setup();
    press(/^Change/);
    expect(box().value).toBe('We are the brokerage');
    const save = screen.getByRole('button', { name: 'Save' });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(box(), { target: { value: 'This is Praneeth' } });
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledWith({
      action: 'change',
      message_index: 2,
      text: 'This is Praneeth',
    });
    await vi.waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  });

  it('takes a removal without a reason', () => {
    const onSave = setup({
      feedback: [other, { action: 'change', message_index: 2, text: 'x' }],
    });
    press(/^Remove/);
    press(/^Save$/);
    expect(onSave).toHaveBeenCalledWith({
      action: 'remove',
      message_index: 2,
      text: '',
    });
  });

  it('keeps the draft when saving fails', async () => {
    const onSave = setup({}, false);
    press(/^Add after/);
    fireEvent.change(box(), { target: { value: 'Sorry for the mix-up' } });
    press(/^Save$/);
    await vi.waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(box().value).toBe('Sorry for the mix-up');
  });

  it('offers only a following reply on a customer message', () => {
    setup({ sender: 'customer' });
    expect(screen.queryByRole('button', { name: /^Change/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Add after/ })).toBeTruthy();
  });

  it('deletes a saved suggestion', () => {
    const mine: ReviewFeedback = {
      action: 'remove',
      message_index: 2,
      text: 'spam',
    };
    const onSave = setup({ feedback: [other, mine] });
    press(/^Delete suggestion/);
    expect(onSave).toHaveBeenCalledWith({
      action: 'remove',
      message_index: 2,
      text: null,
    });
  });
});
