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
import type { Property } from '@/types';
import { PropertyShareDialog } from './property-share-dialog';

const toast = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
}));
vi.mock('sonner', () => ({ toast }));

const contacts = [
  {
    id: 'c1',
    name: 'Asha Rao',
    phone: '919800000001',
    classification: 'Buyer',
    status: 'active',
    last_contacted_at: '2026-12-20T10:00:00.000Z',
  },
  {
    id: 'c2',
    name: 'Imran Shaikh',
    phone: '919800000002',
    classification: 'Buyer',
    status: 'active',
    last_contacted_at: '2026-12-19T10:00:00.000Z',
  },
];

function chain(result: unknown): unknown {
  const proxy: unknown = new Proxy(function () {}, {
    get(_t, prop) {
      if (prop === 'then') {
        return (
          resolve: (v: unknown) => unknown,
          reject: (e: unknown) => unknown
        ) => Promise.resolve(result).then(resolve, reject);
      }
      return () => proxy;
    },
    apply: () => proxy,
  });
  return proxy;
}

const client = {
  from: (table: string) =>
    chain({ data: table === 'contacts' ? contacts : [], error: null }),
  rpc: () => chain({ data: [], error: null }),
};

vi.mock('@/lib/supabase/client', () => ({ createClient: () => client }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'u1' },
    accountId: 'a1',
    profile: { full_name: 'Praneeth', phone: '919900000000' },
  }),
}));
vi.mock('@/hooks/useCan', () => ({ useCan: () => true }));
vi.mock('@/lib/contacts/inquired-intent', () => ({
  attachInquiredListingTypes: async (
    _supabase: unknown,
    _account: string,
    rows: unknown[]
  ) => rows,
}));

const property = {
  id: 'p1',
  title: '60x40 Semi-Commercial Plot in BTM 4th Stage',
  type: 'Plot',
  price: 52800000,
  images: [],
  documents: [],
  private_images: [],
  is_published: true,
} as unknown as Property;

const PAUSED =
  'WhatsApp is limiting marketing messages to them until 28 Dec, 4:00 pm.';

type Answer = { status: number; body: unknown } | Error;
let chatCheck: Answer;
let tab: {
  opener: unknown;
  closed: boolean;
  location: { href: string };
  close: () => void;
} | null;
const fetchMock = vi.fn();
const openMock = vi.fn();

const calls = (path: string) =>
  fetchMock.mock.calls.filter(([url]) => String(url).includes(path));

beforeEach(() => {
  chatCheck = { status: 200, body: { data: { allowed: true } } };
  tab = {
    opener: window,
    closed: false,
    location: { href: '' },
    close: vi.fn(() => {
      if (tab) tab.closed = true;
    }),
  };
  openMock.mockImplementation(() => tab);
  fetchMock.mockImplementation(async (url: string) => {
    if (String(url).includes('/personal-chat')) {
      if (chatCheck instanceof Error) throw chatCheck;
      const { status, body } = chatCheck;
      return { ok: status < 400, status, json: async () => body };
    }
    if (String(url).includes('/share-log')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { recorded: 1, failed: [] } }),
      };
    }
    if (String(url).includes('/share-grants')) {
      return { ok: true, status: 200, json: async () => ({ data: [] }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(window, 'open').mockImplementation(openMock);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function dialog(shown: Property, open = true) {
  return (
    <PropertyShareDialog open={open} onOpenChange={() => {}} property={shown} />
  );
}

function renderDialog() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrap = (node: React.ReactNode) => (
    <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>
  );
  const view = render(wrap(dialog(property)));
  return (shown: Property, open = true) =>
    view.rerender(wrap(dialog(shown, open)));
}

async function openChatWith(name: string) {
  const label = await screen.findByText(name, {}, { timeout: 4000 });
  const row = label.closest('.justify-between') as HTMLElement;
  const button = [...row.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('WhatsApp')
  );
  fireEvent.click(button as HTMLElement);
}

describe('[PRP-103] a personal WhatsApp share from the listing share dialog', () => {
  it('records nothing when the chat opens, and the one share when Sent is pressed', async () => {
    renderDialog();
    await openChatWith('Asha Rao');
    await screen.findByText('Did you send it to Asha Rao?');
    expect(tab?.location.href).toContain('https://wa.me/919800000001?text=');
    expect(tab?.opener).toBeNull();
    expect(calls('/share-log')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Sent' }));
    await waitFor(() => expect(calls('/share-log')).toHaveLength(1));
    expect(JSON.parse(calls('/share-log')[0][1].body)).toMatchObject({
      property_id: 'p1',
      journey_visible: true,
      recipients: [{ contact_id: 'c1' }],
    });
    expect(screen.queryByText('Did you send it to Asha Rao?')).toBeNull();
  });

  it('records nothing when the agent did not send it', async () => {
    renderDialog();
    await openChatWith('Asha Rao');
    fireEvent.click(
      await screen.findByRole('button', { name: 'I did not send it' })
    );
    expect(screen.queryByText('Did you send it to Asha Rao?')).toBeNull();
    expect(calls('/share-log')).toHaveLength(0);
  });

  it('asks about each opened chat on its own', async () => {
    renderDialog();
    await openChatWith('Asha Rao');
    await screen.findByText('Did you send it to Asha Rao?');
    await openChatWith('Imran Shaikh');
    await screen.findByText('Did you send it to Imran Shaikh?');

    fireEvent.click(screen.getAllByRole('button', { name: 'Sent' })[1]);
    await waitFor(() => expect(calls('/share-log')).toHaveLength(1));
    expect(JSON.parse(calls('/share-log')[0][1].body).recipients).toEqual([
      expect.objectContaining({ contact_id: 'c2' }),
    ]);
    expect(screen.getByText('Did you send it to Asha Rao?')).toBeTruthy();
  });

  it('warns while WhatsApp is limiting messages to them, and opens the chat once confirmed', async () => {
    chatCheck = {
      status: 200,
      body: { data: { allowed: true, warning: PAUSED } },
    };
    renderDialog();
    fireEvent.click(await screen.findByRole('button', { name: /Exact locat/ }));
    await openChatWith('Asha Rao');
    await screen.findByText(PAUSED);
    const grants = () =>
      calls('/share-grants').filter(([, init]) => init?.method === 'POST');
    expect(tab?.close).toHaveBeenCalled();
    expect(tab?.location.href).toBe('');
    expect(screen.queryByText(/Did you send it/)).toBeNull();
    expect(grants()).toHaveLength(0);

    tab!.closed = false;
    fetchMock.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ data: { token: 'tok' } }),
    }));
    fireEvent.click(screen.getByRole('button', { name: 'Open WhatsApp' }));
    await screen.findByText('Did you send it to Asha Rao?');
    expect(tab?.location.href).toContain('https://wa.me/919800000001?text=');
    expect(calls('/personal-chat')).toHaveLength(1);
    expect(grants()).toHaveLength(1);
    expect(calls('/share-log')).toHaveLength(0);
  });

  it('opens no chat when the warning is cancelled', async () => {
    chatCheck = {
      status: 200,
      body: { data: { allowed: true, warning: PAUSED } },
    };
    renderDialog();
    await openChatWith('Asha Rao');
    await screen.findByText(PAUSED);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText(PAUSED)).toBeNull());
    expect(openMock).toHaveBeenCalledTimes(1);
    expect(tab?.location.href).toBe('');
    expect(screen.queryByText(/Did you send it/)).toBeNull();
  });

  it('opens the chat when the limit could not be checked', async () => {
    chatCheck = new Error('offline');
    renderDialog();
    await openChatWith('Asha Rao');
    await screen.findByText('Did you send it to Asha Rao?');
    expect(tab?.location.href).toContain('https://wa.me/919800000001?text=');
  });

  it('opens no chat when the server refuses it', async () => {
    chatCheck = { status: 404, body: { error: 'Contact not found' } };
    renderDialog();
    await openChatWith('Asha Rao');
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Contact not found')
    );
    expect(tab?.location.href).toBe('');
    expect(screen.queryByText(/Did you send it/)).toBeNull();
  });

  it('does not count a chat the browser blocked, or a tab closed before it loaded', async () => {
    const real = tab;
    tab = null;
    renderDialog();
    await openChatWith('Asha Rao');
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining('blocked')
      )
    );
    expect(calls('/personal-chat')).toHaveLength(0);

    tab = { ...real!, closed: true };
    await openChatWith('Asha Rao');
    await waitFor(() => expect(calls('/personal-chat')).toHaveLength(1));
    await waitFor(() =>
      expect(
        screen
          .getAllByRole('button', { name: 'WhatsApp' })
          .every((b) => !(b as HTMLButtonElement).disabled)
      ).toBe(true)
    );
    expect(tab.location.href).toBe('');
    expect(screen.queryByText(/Did you send it/)).toBeNull();
  });

  it('keeps an unanswered chat with its own listing', async () => {
    const show = renderDialog();
    await openChatWith('Asha Rao');
    await screen.findByText('Did you send it to Asha Rao?');
    show({ ...property, id: 'p2', title: 'Another plot' } as Property);
    expect(screen.queryByText('Did you send it to Asha Rao?')).toBeNull();
    show(property, false);
    show(property);
    expect(
      await screen.findByText('Did you send it to Asha Rao?')
    ).toBeTruthy();
    expect(calls('/share-log')).toHaveLength(0);
  });
});
