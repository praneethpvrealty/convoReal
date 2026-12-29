// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { PersonalSendDialog } from './personal-send-dialog';

const fetchMock = vi.fn();
const reply = (data: unknown) =>
  new Response(JSON.stringify({ data }), { status: 200 });
const row = (label: string, tick: boolean, warning?: string) => ({
  label,
  tick,
  warning,
  ref: { entity: 'contacts', id: label },
});
const list = {
  title: 'Message 1 person from your WhatsApp',
  summary: 'It did not reach 2 of 5.',
  groups: [
    { heading: 'Who gets it', items: [row('Asha', true)] },
    {
      heading: 'Under WhatsApp’s marketing limit, not ticked',
      items: [row('Charu', false, 'Only if they expect it.')],
    },
  ],
  notes: [],
  followUp: {
    broadcastId: 'b1',
    name: 'Update',
    message: 'Open on Sunday.',
    listing: { id: 'p1', title: 'Harbour View' },
  },
};

function open(onSent = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PersonalSendDialog broadcastId="b1" onSent={onSent} onClose={() => {}} />
    </QueryClientProvider>
  );
  return onSent;
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(window, 'open').mockReturnValue({
    location: { href: '' },
    close: () => {},
  } as unknown as Window);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('PersonalSendDialog', () => {
  it('[BRC-006] opens a chat, and records a send only when the member says it went', async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? reply({ url: 'https://wa.me/919800000001?text=Hi', linked: false })
        : init?.method === 'PATCH'
          ? reply({ recorded: true })
          : reply(list)
    );
    const onSent = open();
    fireEvent.click(await screen.findByLabelText(/own link to Harbour View/));
    fireEvent.click(
      screen.getByRole('button', { name: 'Start in my WhatsApp' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Asha’s chat' }));

    const sent = await screen.findByRole('button', { name: 'Sent. Finish' });
    const post = fetchMock.mock.calls.find(
      ([, init]) => init?.method === 'POST'
    );
    expect(post?.[0]).toBe('/api/broadcasts/b1/personal');
    expect(JSON.parse(post?.[1].body)).toEqual({
      contact_id: 'Asha',
      property_id: null,
      message: 'Open on Sunday.',
    });
    expect(onSent).not.toHaveBeenCalled();

    fireEvent.click(sent);
    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Sent from your WhatsApp')).toBeTruthy();
  });

  it('[BRC-006] shows a limited person’s warning before their chat, once ticked', async () => {
    fetchMock.mockImplementation(async () =>
      reply({ ...list, groups: [list.groups[1]] })
    );
    open();
    const start = await screen.findByRole<HTMLButtonElement>('button', {
      name: 'Tick who to message',
    });
    expect(start.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Charu' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Start in my WhatsApp' })
    );
    expect(screen.getByText('Only if they expect it.')).toBeTruthy();
  });

  it('[BRC-006] waits for a message when the broadcast’s cannot be repeated', async () => {
    fetchMock.mockImplementation(async () =>
      reply({ ...list, followUp: { ...list.followUp, message: '' } })
    );
    open();
    const start = await screen.findByRole<HTMLButtonElement>('button', {
      name: 'Start in my WhatsApp',
    });
    expect(start.disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'Hello again' },
    });
    expect(start.disabled).toBe(false);
  });
});
