// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "disableIframePageLoading": true, "disableJavaScriptFileLoading": true, "disableCSSFileLoading": true } }

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const nav = vi.hoisted(() => ({
  params: new URLSearchParams(),
  listeners: new Set<() => void>(),
}));

function visit(url: string) {
  nav.params = new URLSearchParams(url.split('?')[1] ?? '');
  nav.listeners.forEach((listener) => listener());
}

vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    useSearchParams: () =>
      useSyncExternalStore(
        (listener) => {
          nav.listeners.add(listener);
          return () => nav.listeners.delete(listener);
        },
        () => nav.params
      ),
  };
});

const auth = vi.hoisted(() => ({
  value: {
    orgRole: 'org_agent',
    accountId: 'acct-1',
    user: { id: 'u1' },
    profile: { phone: null },
  },
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth.value }));
vi.mock('@/hooks/useRealtime', () => ({
  useRealtime: () => ({ isConnected: true }),
}));
vi.mock('@/components/inbox/message-thread', () => ({
  MessageThread: ({
    conversation,
  }: {
    conversation: { id: string } | null;
  }) => <div data-testid="thread">{conversation?.id ?? 'none'}</div>,
}));
vi.mock('@/components/inbox/contact-sidebar', () => ({
  ContactSidebar: () => null,
}));

const db = vi.hoisted(() => ({
  page: [] as unknown[],
  byId: {} as Record<string, unknown>,
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: { getSession: async () => ({ data: { session: null } }) },
    rpc: async () => ({ data: [], error: null }),
    from: () => {
      let id: string | null = null;
      const query: unknown = new Proxy(
        {},
        {
          get: (_target, method) => {
            if (method === 'maybeSingle') {
              return async () => ({
                data: id ? (db.byId[id] ?? null) : null,
                error: null,
              });
            }
            if (method === 'then') {
              return (resolve: (value: unknown) => unknown) =>
                Promise.resolve({ data: db.page, error: null }).then(resolve);
            }
            return (column: unknown, value: unknown) => {
              if (method === 'eq' && column === 'id') id = String(value);
              return query;
            };
          },
        }
      );
      return query;
    },
  }),
}));

import InboxPage from './page';

function conversation(id: string, name: string) {
  return {
    id,
    account_id: 'acct-1',
    contact_id: `contact-${id}`,
    status: 'open',
    assigned_agent_id: 'u1',
    unread_count: 0,
    is_archived: false,
    last_message_at: '2026-10-03T10:00:00.000Z',
    contact: { id: `contact-${id}`, name, phone: '+919800000001' },
  };
}

function open(url: string) {
  visit(url);
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <InboxPage />
    </QueryClientProvider>
  );
}

const thread = () => screen.getByTestId('thread').textContent;

beforeEach(() => {
  db.page = [conversation('c1', 'Adithi'), conversation('c2', 'Naveen')];
  db.byId = { old: conversation('old', 'Kiran') };
  vi.spyOn(window.history, 'replaceState').mockImplementation(
    (_state, _title, url) => visit(String(url))
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('InboxPage deep links', () => {
  it.each(['c', 'conversation'])(
    '[UIX-012] opens the chat named by ?%s=',
    async (param) => {
      open(`/inbox?${param}=c2`);
      await waitFor(() => expect(thread()).toBe('c2'));
    }
  );

  it('[UIX-012] opens a notification chat that is not in the loaded page', async () => {
    open('/inbox?conversation=old');
    await waitFor(() => expect(thread()).toBe('old'));
  });

  it.each(['c', 'conversation'])(
    '[UIX-012] opens a loaded chat from a ?%s= link clicked while the inbox is open',
    async (param) => {
      open('/inbox');
      await waitFor(() =>
        expect(document.body.textContent).toContain('Naveen')
      );
      expect(thread()).toBe('none');

      act(() => visit(`/inbox?${param}=c2`));
      await waitFor(() => expect(thread()).toBe('c2'));

      fireEvent.click(screen.getByText('Adithi'));
      await waitFor(() => expect(thread()).toBe('c1'));

      act(() => visit(`/inbox?${param}=c2`));
      await waitFor(() => expect(thread()).toBe('c2'));
    }
  );
});
