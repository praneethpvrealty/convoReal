// @vitest-environment happy-dom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CopilotEventCard } from '@/lib/copilot/commands';

const search = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: search.rows, isError: false }),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ accountId: 'a1' }) }));
vi.mock('@/components/contacts/quick-add-contact', () => ({
  QuickAddContact: ({
    onCreated,
  }: {
    onCreated: (contact: { id: string }) => void;
  }) => (
    <button type="button" onClick={() => onCreated({ id: 'new' })}>
      Quick add
    </button>
  ),
}));

import { CopilotEventCardFields } from './copilot-event-card';

const event: CopilotEventCard = {
  title: 'Meeting',
  date: '2026-12-30',
  time: '10:00',
  timeAssumed: true,
  contactId: null,
  unmatchedName: 'Ramesh',
  suggestions: [{ id: 'c1', name: 'Ramesh Rao', detail: 'Investor' }],
  location: null,
};
const action = {
  id: 'card-1',
  type: 'create_event' as const,
  title: 'Add this meeting to the calendar?',
  description: '',
  confirmLabel: 'Add at 10:00 am',
  fields: [
    { label: 'What', value: 'Meeting', edit: 'title' as const },
    { label: 'When', value: 'Wed, 30 Dec', edit: 'when' as const },
    { label: 'With', value: 'Ramesh', edit: 'person' as const },
  ],
  event,
};
const onChange = vi.fn();
const onEditing = vi.fn();
const request = vi.fn();

const show = (locked = false) =>
  render(
    <CopilotEventCardFields
      action={action}
      event={event}
      locked={locked}
      onChange={onChange}
      onEditing={onEditing}
    />
  );
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }));
const sent = () => JSON.parse(request.mock.calls[0][1].body).changes;

beforeEach(() => {
  onChange.mockClear();
  onEditing.mockClear();
  request
    .mockReset()
    .mockImplementation(async () => Response.json({ data: action }));
  vi.stubGlobal('fetch', request);
  search.rows = [];
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('CopilotEventCardFields', () => {
  it('[CPL-052] asks for the time and stores a one-tap answer', async () => {
    show();
    expect(screen.getByText('What time?')).toBeTruthy();
    press('5 pm');
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(action));
    expect(sent()).toEqual({ time: '17:00' });
    expect(onEditing).toHaveBeenLastCalledWith(false);
  });

  it('[CPL-053] links a suggested, a found or a new contact', async () => {
    show();
    press(/Ramesh Rao/);
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(sent()).toEqual({ contactId: 'c1' });

    search.rows = [{ id: 'c2', name: 'Ramesh Gowda', phone: null }];
    request.mockClear();
    press('Search or add');
    press(/Ramesh Gowda/);
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
    expect(sent()).toEqual({ contactId: 'c2' });

    request.mockClear();
    press('Search or add');
    press('Quick add');
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(3));
    expect(sent()).toEqual({ contactId: 'new' });
  });

  it('[CPL-054] changes a row in place and keeps the editor open on failure', async () => {
    request.mockResolvedValue(
      Response.json({ error: 'This card has expired.' }, { status: 410 })
    );
    show();
    press(/Change What/);
    expect(onEditing).toHaveBeenLastCalledWith(true);
    fireEvent.change(screen.getByRole('textbox', { name: 'What' }), {
      target: { value: 'Site visit' },
    });
    press('Update card');
    expect((await screen.findByRole('alert')).textContent).toContain('expired');
    expect(sent()).toEqual({ title: 'Site visit' });
    expect(onChange).not.toHaveBeenCalled();
    expect(onEditing).toHaveBeenLastCalledWith(true);
  });

  it('[CPL-054] a new date alone does not claim a time', async () => {
    show();
    press(/Change When/);
    fireEvent.change(screen.getByLabelText('Date'), {
      target: { value: '2026-12-31' },
    });
    press('Update card');
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(sent()).toEqual({ date: '2026-12-31' });
  });

  it('[CPL-054] stops holding confirm when the Helper closes, even if a change then fails', async () => {
    let fail!: (error: Error) => void;
    request.mockReturnValue(
      new Promise((_, reject) => {
        fail = reject;
      })
    );
    const view = show();
    press(/Change What/);
    press('Update card');
    expect(onEditing).toHaveBeenLastCalledWith(true);
    view.unmount();
    expect(onEditing).toHaveBeenLastCalledWith(false);
    const calls = onEditing.mock.calls.length;
    fail(new Error('offline'));
    await waitFor(() =>
      expect(onEditing.mock.calls.length).toBeGreaterThan(calls)
    );
    expect(onEditing).toHaveBeenLastCalledWith(false);
  });

  it('[CPL-054] offers nothing to change once the card is saved', () => {
    show(true);
    expect(screen.queryAllByRole('button')).toEqual([]);
  });
});
