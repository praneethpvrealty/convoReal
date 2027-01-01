// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "disableIframePageLoading": true, "disableJavaScriptFileLoading": true, "disableCSSFileLoading": true } }

import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  render,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Conversation } from '@/types';

vi.mock('next/navigation', () => ({
  useSearchParams: () => search.params,
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    orgRole: 'org_agent',
    accountId: 'acct-1',
    user: { id: 'u1' },
    profile: { phone: null },
  }),
}));

const search = vi.hoisted(() => ({ params: new URLSearchParams() }));

const fetches = vi.hoisted(() => ({
  resolvers: [] as Array<{
    calls: Array<[string, unknown[]]>;
    resolve: (rows: unknown) => void;
    reject: (error: unknown) => void;
  }>,
  updates: [] as Array<{
    patch: unknown;
    result: { data: unknown[] | null; error: unknown };
  }>,
  undoResult: { data: [{ id: 'c1' }], error: null } as {
    data: unknown[] | null;
    error: unknown;
  },
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    rpc: () => Promise.resolve({ data: [], error: null }),
    from: () => {
      const calls: Array<[string, unknown[]]> = [];
      let patch: unknown = null;
      const settle = (single: boolean) => {
        if (patch !== null) {
          const result =
            (patch as { is_archived: boolean }).is_archived === false
              ? fetches.undoResult
              : { data: [{ id: 'c1' }], error: null };
          fetches.updates.push({ patch, result });
          return Promise.resolve(result);
        }
        return new Promise<unknown>((resolve, reject) => {
          fetches.resolvers.push({ calls, resolve, reject });
        }).then(
          (rows) => ({
            data: single ? ((rows as unknown[])[0] ?? null) : rows,
            error: null,
          }),
          (error) => ({ data: null, error })
        );
      };
      const query: Record<string, unknown> = {};
      for (const method of [
        'select',
        'not',
        'order',
        'eq',
        'neq',
        'gt',
        'is',
        'lt',
        'in',
        'or',
        'range',
        'limit',
      ]) {
        query[method] = (...args: unknown[]) => {
          calls.push([method, args]);
          return query;
        };
      }
      query.update = (value: unknown) => {
        patch = value;
        return query;
      };
      query.maybeSingle = () => {
        calls.push(['maybeSingle', []]);
        return settle(true);
      };
      query.then = (
        onFulfilled: (value: unknown) => unknown,
        onRejected?: (reason: unknown) => unknown
      ) => settle(false).then(onFulfilled, onRejected);
      return query;
    },
  }),
}));

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));

import { ConversationList } from '@/components/inbox/conversation-list';

function conversation(id: string, name: string): Conversation {
  return {
    id,
    account_id: 'acct-1',
    contact_id: `contact-${id}`,
    status: 'open',
    unread_count: 0,
    is_archived: false,
    last_message_at: '2026-10-03T10:00:00.000Z',
    contact: { id: `contact-${id}`, name, phone: '+919800000001' },
  } as unknown as Conversation;
}

function mount(client: QueryClient, onConversationsLoaded: () => void) {
  return render(
    <QueryClientProvider client={client}>
      <ConversationList
        activeConversationId={null}
        onSelect={() => {}}
        conversations={[]}
        onConversationsLoaded={onConversationsLoaded}
      />
    </QueryClientProvider>
  );
}

function Inbox() {
  const [rows, setRows] = useState<Conversation[]>([]);
  return (
    <ConversationList
      activeConversationId={null}
      onSelect={() => {}}
      conversations={rows}
      onConversationsLoaded={setRows}
    />
  );
}

const loadingList = () =>
  screen.queryByRole('status', { name: 'Loading conversations' });

afterEach(() => {
  cleanup();
  fetches.resolvers.length = 0;
  fetches.updates.length = 0;
  fetches.undoResult = { data: [{ id: 'c1' }], error: null };
  search.params = new URLSearchParams();
  toasts.success.mockReset();
  toasts.error.mockReset();
});

describe('ConversationList', () => {
  it('serves the cached list at once on a return visit and refetches behind it', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const first = vi.fn();
    const view = mount(client, first);

    expect(loadingList()).toBeTruthy();
    await waitFor(() => expect(fetches.resolvers).toHaveLength(1));
    fetches.resolvers[0].resolve([conversation('c1', 'Adithi')]);
    await waitFor(() => expect(first).toHaveBeenCalledTimes(1));
    expect(first.mock.calls[0][0]).toHaveLength(1);
    await waitFor(() => expect(loadingList()).toBeNull());

    view.unmount();

    const second = vi.fn();
    mount(client, second);

    await waitFor(() => expect(second).toHaveBeenCalledTimes(1));
    expect(second.mock.calls[0][0].map((c: Conversation) => c.id)).toEqual([
      'c1',
    ]);
    expect(loadingList()).toBeNull();
    await waitFor(() => expect(fetches.resolvers).toHaveLength(2));

    fetches.resolvers[1].resolve([
      conversation('c2', 'Naveen'),
      conversation('c1', 'Adithi'),
    ]);
    await waitFor(() => expect(second).toHaveBeenCalledTimes(2));
    expect(second.mock.calls[1][0].map((c: Conversation) => c.id)).toEqual([
      'c2',
      'c1',
    ]);
  });

  it('[UIX-012] shows a retryable error, not the empty state, when the fetch fails', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onLoaded = vi.fn();
    mount(client, onLoaded);

    await waitFor(() => expect(fetches.resolvers).toHaveLength(1));
    fetches.resolvers[0].reject({
      message: 'permission denied',
      details: '',
      hint: '',
      code: '42501',
    });

    await waitFor(() => expect(loadingList()).toBeNull());
    expect(screen.getByRole('alert').textContent).toContain(
      "Couldn't load conversations"
    );
    expect(screen.getByRole('button', { name: /Retry/ })).toBeTruthy();
    expect(screen.queryByText('No conversations found')).toBeNull();
    expect(onLoaded).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalledWith(
      'Failed to fetch conversations:',
      expect.objectContaining({ code: '42501' })
    );
    logged.mockRestore();
  });

  it.each(['c=draft-1', 'conversation=draft-1'])(
    '[UIX-012] fetches a conversation deep-linked as ?%s that is missing from the page, even with no messages',
    async (query) => {
      search.params = new URLSearchParams(query);
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const onLoaded = vi.fn();
      mount(client, onLoaded);

      await waitFor(() => expect(fetches.resolvers).toHaveLength(1));
      const page = fetches.resolvers[0];
      expect(page.calls).toContainEqual(['limit', [50]]);
      expect(page.calls.some(([method]) => method === 'range')).toBe(false);
      page.resolve([conversation('c1', 'Adithi')]);

      await waitFor(() => expect(fetches.resolvers).toHaveLength(2));
      const pinned = fetches.resolvers[1];
      expect(pinned.calls).toContainEqual(['eq', ['id', 'draft-1']]);
      expect(pinned.calls.some(([method]) => method === 'not')).toBe(false);
      pinned.resolve([
        { ...conversation('draft-1', 'Naveen'), last_message_at: null },
      ]);

      await waitFor(() =>
        expect(
          onLoaded.mock.calls.at(-1)?.[0].map((c: Conversation) => c.id)
        ).toEqual(['draft-1', 'c1'])
      );
    }
  );

  it('[UIX-012] selects a loaded conversation when a link to it is followed from inside the inbox', () => {
    search.params = new URLSearchParams();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const onSelect = vi.fn();
    const rows = [conversation('c1', 'Adithi'), conversation('c2', 'Naveen')];
    const list = (active: string) => (
      <QueryClientProvider client={client}>
        <ConversationList
          activeConversationId={active}
          onSelect={onSelect}
          conversations={rows}
          onConversationsLoaded={() => {}}
        />
      </QueryClientProvider>
    );
    const view = render(list('c1'));
    search.params = new URLSearchParams('conversation=c2');
    view.rerender(list('c1'));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(rows[1]);
    search.params = new URLSearchParams('c=c2');
    view.rerender(list('c2'));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('[UIX-012] offers a retry when the deep-linked conversation lookup fails', async () => {
    search.params = new URLSearchParams('c=draft-1');
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    mount(client, vi.fn());

    await waitFor(() => expect(fetches.resolvers).toHaveLength(1));
    fetches.resolvers[0].resolve([conversation('c1', 'Adithi')]);
    await waitFor(() => expect(fetches.resolvers).toHaveLength(2));
    fetches.resolvers[1].reject({ message: 'network down' });

    expect((await screen.findByRole('alert')).textContent).toContain(
      "Couldn't load conversations"
    );
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }));
    await waitFor(() =>
      expect(
        fetches.resolvers.filter(({ calls }) =>
          calls.some(
            ([method, args]) =>
              method === 'eq' && args[0] === 'id' && args[1] === 'draft-1'
          )
        )
      ).toHaveLength(2)
    );
  });

  it('[UIX-012] pages the list and offers Load more while a page comes back full', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const rows = Array.from({ length: 50 }, (_, i) =>
      conversation(`c${i}`, `Lead ${i}`)
    );
    render(
      <QueryClientProvider client={client}>
        <ConversationList
          activeConversationId={null}
          onSelect={() => {}}
          conversations={rows}
          onConversationsLoaded={() => {}}
        />
      </QueryClientProvider>
    );
    await waitFor(() => expect(fetches.resolvers).toHaveLength(1));
    fetches.resolvers[0].resolve(rows);

    const more = await screen.findByRole('button', { name: 'Load more' });
    fireEvent.click(more);
    await waitFor(() => expect(fetches.resolvers).toHaveLength(2));
    expect(fetches.resolvers[1].calls).toContainEqual([
      'or',
      [
        'last_message_at.lt."2026-10-03T10:00:00.000Z",last_message_at.is.null,and(last_message_at.eq."2026-10-03T10:00:00.000Z",id.lt."c49")',
      ],
    ]);
    fetches.resolvers[1].resolve([conversation('c50', 'Last')]);
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
    );
  });

  it('[UIX-012] searches on the server so a thread beyond the loaded page is found', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const view = render(
      <QueryClientProvider client={client}>
        <ConversationList
          activeConversationId={null}
          onSelect={() => {}}
          conversations={[]}
          onConversationsLoaded={() => {}}
        />
      </QueryClientProvider>
    );
    await waitFor(() => expect(fetches.resolvers).toHaveLength(1));
    fetches.resolvers[0].resolve([]);

    fireEvent.change(view.getByPlaceholderText('Search conversations...'), {
      target: { value: 'Ravi' },
    });
    await waitFor(() =>
      expect(
        fetches.resolvers.some(({ calls }) =>
          calls.some(
            ([method, args]) =>
              method === 'or' &&
              (args[1] as { referencedTable?: string } | undefined)
                ?.referencedTable === 'contacts'
          )
        )
      ).toBe(true)
    );
    const contactLookup = fetches.resolvers.find(({ calls }) =>
      calls.some(
        ([method, args]) =>
          method === 'select' && args[0] === 'id, contacts!inner(id)'
      )
    )!;
    contactLookup.resolve([{ id: 'far-away' }]);

    await waitFor(() =>
      expect(
        fetches.resolvers.some(({ calls }) =>
          calls.some(
            ([method, args]) =>
              method === 'or' && String(args[0]).includes('id.in.(far-away)')
          )
        )
      ).toBe(true)
    );
  });

  describe('[INB-076] while a search is running', () => {
    async function openInbox() {
      render(
        <QueryClientProvider
          client={
            new QueryClient({ defaultOptions: { queries: { retry: false } } })
          }
        >
          <Inbox />
        </QueryClientProvider>
      );
      await waitFor(() => expect(fetches.resolvers).toHaveLength(1));
      fetches.resolvers[0].resolve([
        { ...conversation('c1', 'Adithi'), assigned_agent_id: 'u1' },
        { ...conversation('c2', 'Naveen'), assigned_agent_id: 'u1' },
      ]);
      await screen.findByText('Adithi');
      const seen: string[] = [];
      const note = () => {
        const state = [
          ...['Adithi', 'Naveen', 'No conversations found'].filter((text) =>
            screen.queryByText(text)
          ),
          ...(loadingList() ? ['loading'] : []),
        ].join('+');
        if (seen.at(-1) !== state) seen.push(state);
      };
      const observer = new MutationObserver(note);
      observer.observe(document.body, { childList: true, subtree: true });
      const type = (value: string) => {
        seen.length = 0;
        fireEvent.change(
          screen.getByPlaceholderText('Search conversations...'),
          { target: { value } }
        );
        note();
      };
      const answer = async (count: number, rows: unknown[]) => {
        await waitFor(() => expect(fetches.resolvers).toHaveLength(count));
        fetches.resolvers[count - 1].resolve(rows);
      };
      return { seen, type, answer };
    }

    it('never brings the old rows back for a search nothing matches', async () => {
      const { seen, type, answer } = await openInbox();
      type('zzskydivecheck');
      await answer(2, []);
      await answer(3, []);
      await screen.findByText('No conversations found');
      expect(seen).toEqual(['loading', 'No conversations found']);
    });

    it('keeps a loaded match on screen and nothing else', async () => {
      const { seen, type, answer } = await openInbox();
      type('navee');
      await answer(2, [{ id: 'c2' }]);
      await waitFor(() => expect(fetches.resolvers).toHaveLength(3));
      expect(seen).toEqual(['Naveen']);
    });

    it('returns to the inbox at once when the box is cleared', async () => {
      const { seen, type, answer } = await openInbox();
      type('zzskydivecheck');
      await answer(2, []);
      await answer(3, []);
      await screen.findByText('No conversations found');
      type('');
      await screen.findByText('Adithi');
      expect(seen).toEqual(['Adithi+Naveen']);
    });
  });

  describe('[INB-076] when a search answers late or fails', () => {
    const DEBOUNCE_MS = 250;
    const EMPTY = 'No conversations found';

    const pass = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });

    const isLookup = ({ calls }: (typeof fetches.resolvers)[number]) =>
      calls.some(
        ([method, args]) =>
          method === 'select' && args[0] === 'id, contacts!inner(id)'
      );

    const request = (kind: 'lookup' | 'rows', term: string) => {
      const match = fetches.resolvers.findLast(
        (entry) =>
          isLookup(entry) === (kind === 'lookup') &&
          entry.calls.some(
            ([method, args]) =>
              method === 'or' && String(args[0]).includes(term)
          )
      );
      if (!match) throw new Error(`no ${kind} request for ${term}`);
      return match;
    };

    const answer = async (
      kind: 'lookup' | 'rows',
      term: string,
      rows: unknown[]
    ) => {
      request(kind, term).resolve(rows);
      await pass(1);
    };

    const fail = async (kind: 'lookup' | 'rows', term: string) => {
      request(kind, term).reject(new Error('offline'));
      await pass(1);
    };

    const shown = () =>
      [
        ...['Adithi', 'Naveen', EMPTY].filter((text) =>
          screen.queryByText(text)
        ),
        ...(loadingList() ? ['loading'] : []),
        ...(screen.queryByRole('alert') ? ['error'] : []),
      ].join('+');

    const type = (value: string) =>
      fireEvent.change(screen.getByPlaceholderText('Search conversations...'), {
        target: { value },
      });

    async function openInbox() {
      render(
        <QueryClientProvider
          client={
            new QueryClient({ defaultOptions: { queries: { retry: false } } })
          }
        >
          <Inbox />
        </QueryClientProvider>
      );
      await pass(1);
      fetches.resolvers[0].resolve([
        { ...conversation('c1', 'Adithi'), assigned_agent_id: 'u1' },
        { ...conversation('c2', 'Naveen'), assigned_agent_id: 'u1' },
      ]);
      await pass(1);
      expect(shown()).toBe('Adithi+Naveen');
    }

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      cleanup();
      vi.useRealTimers();
    });

    it.each([
      ['answers', 'while the new one runs'],
      ['fails', 'while the new one runs'],
      ['answers', 'after the new one is done'],
      ['fails', 'after the new one is done'],
    ] as const)(
      'ignores a replaced search that %s %s',
      async (outcome, when) => {
        const late = async (expected: string) => {
          if (outcome === 'answers')
            await answer('lookup', 'navee', [{ id: 'c2' }]);
          else await fail('lookup', 'navee');
          expect(shown()).toBe(expected);
        };
        await openInbox();
        type('navee');
        await pass(DEBOUNCE_MS);
        type('zzskydivecheck');
        await pass(DEBOUNCE_MS);
        expect(shown()).toBe('loading');
        if (when === 'while the new one runs') await late('loading');
        await answer('lookup', 'zzskydivecheck', []);
        expect(shown()).toBe('loading');
        await answer('rows', 'zzskydivecheck', []);
        expect(shown()).toBe(EMPTY);
        if (when === 'after the new one is done') await late(EMPTY);
      }
    );

    it.each(['answers', 'fails'] as const)(
      'keeps the inbox when a search %s just after the box is cleared',
      async (outcome) => {
        await openInbox();
        type('zzskydivecheck');
        await pass(DEBOUNCE_MS);
        await answer('lookup', 'zzskydivecheck', []);
        type('');
        expect(shown()).toBe('Adithi+Naveen');

        if (outcome === 'answers') await answer('rows', 'zzskydivecheck', []);
        else await fail('rows', 'zzskydivecheck');
        expect(shown()).toBe('Adithi+Naveen');
        await pass(DEBOUNCE_MS);
        expect(shown()).toBe('Adithi+Naveen');
      }
    );

    it.each(['lookup', 'rows'] as const)(
      'goes from loading to an error when the %s request fails, and Retry finishes the search',
      async (kind) => {
        await openInbox();
        type('zzskydivecheck');
        expect(shown()).toBe('loading');
        await pass(DEBOUNCE_MS);
        expect(shown()).toBe('loading');
        if (kind === 'rows') await answer('lookup', 'zzskydivecheck', []);
        expect(shown()).toBe('loading');
        await fail(kind, 'zzskydivecheck');
        expect(shown()).toBe('error');

        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        await pass(1);
        await answer(kind, 'zzskydivecheck', []);
        if (kind === 'lookup') await answer('rows', 'zzskydivecheck', []);
        expect(shown()).toBe(EMPTY);
      }
    );

    it('returns to the inbox at once when a failed search is cleared', async () => {
      await openInbox();
      type('zzskydivecheck');
      await pass(DEBOUNCE_MS);
      await fail('lookup', 'zzskydivecheck');
      expect(shown()).toBe('error');
      type('');
      expect(shown()).toBe('Adithi+Naveen');
    });
  });

  it('[UIX-012] tells the agent when undoing an archive fails', async () => {
    fetches.undoResult = { data: null, error: { message: 'denied' } };
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const onArchiveChange = vi.fn();
    render(
      <QueryClientProvider client={client}>
        <ConversationList
          activeConversationId={null}
          onSelect={() => {}}
          conversations={[
            { ...conversation('c1', 'Adithi'), assigned_agent_id: 'u1' },
          ]}
          onConversationsLoaded={() => {}}
          onArchiveChange={onArchiveChange}
        />
      </QueryClientProvider>
    );
    await waitFor(() => expect(fetches.resolvers).toHaveLength(1));
    fetches.resolvers[0].resolve([conversation('c1', 'Adithi')]);

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Conversation options',
        expanded: false,
      })
    );
    fireEvent.click(await screen.findByText('Archive'));
    await waitFor(() => expect(toasts.success).toHaveBeenCalled());
    expect(onArchiveChange).toHaveBeenCalledWith('c1', true);

    const options = toasts.success.mock.calls[0][1] as {
      action: { onClick: () => Promise<void> };
    };
    await options.action.onClick();
    expect(toasts.error).toHaveBeenCalledWith(
      expect.stringContaining('still archived')
    );
    expect(onArchiveChange).toHaveBeenCalledTimes(1);
  });
});
