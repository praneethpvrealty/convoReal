import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  persistQueryClientRestore,
  persistQueryClientSave,
  type PersistQueryClientOptions,
} from '@tanstack/react-query-persist-client';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

const CACHE_KEY = 'convoreal-query-cache';
const TERM = 'orchid';

const phone = vi.hoisted(() => ({
  storage: new Map<string, string>(),
  online: true,
  messageSearches: 0,
}));

const passthrough = ({ children }: { children?: ReactNode }) => children;

const thread = {
  id: 'c1',
  account_id: 'acct-1',
  contact_id: 'contact-c1',
  status: 'open',
  unread_count: 0,
  is_archived: false,
  last_message_at: '2026-10-03T10:00:00.000Z',
  last_message_text: 'Synthetic note',
  contact: { id: 'contact-c1', name: 'Fixture Adithi', phone: '+10000000001' },
};
const hit = {
  conversation_id: 'c1',
  message_id: 'm1',
  content_text: 'Asked about the orchid plot',
  created_at: '2026-09-20T10:00:00.000Z',
};

vi.mock('@/lib/supabase', () => {
  const reply = (data: unknown[]) =>
    phone.online
      ? Promise.resolve({ data, error: null })
      : new Promise(() => {});
  const from = () => {
    let contactLookup = false;
    const query: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'neq', 'not', 'order', 'limit'])
      query[method] = () => query;
    query.range = () => query;
    query.or = (_filter: string, options?: unknown) => {
      contactLookup = Boolean(options);
      return query;
    };
    query.then = (
      onFulfilled: (value: unknown) => unknown,
      onRejected?: (reason: unknown) => unknown
    ) => reply(contactLookup ? [] : [thread]).then(onFulfilled, onRejected);
    return query;
  };
  const channel: Record<string, unknown> = {
    on: () => channel,
    subscribe: () => channel,
  };
  return {
    uniqueChannel: (name: string) => name,
    supabase: {
      from,
      rpc: (name: string) => {
        if (name !== 'search_inbox_messages') return reply([]);
        phone.messageSearches += 1;
        return reply([hit]);
      },
      channel: () => channel,
      removeChannel: () => undefined,
    },
  };
});
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => phone.storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      phone.storage.set(key, value);
    },
    removeItem: async (key: string) => {
      phone.storage.delete(key);
    },
  },
}));
vi.mock('@/lib/auth-store', () => ({
  useAuthStore: (select: (state: unknown) => unknown) =>
    select({
      profile: { account_id: 'acct-1', full_name: 'Fixture Agent' },
      session: { user: { id: 'u1', email: 'agent@example.test' } },
    }),
}));
vi.mock('@/lib/conversation-actions', () => ({
  setConversationArchived: vi.fn(),
}));
vi.mock('@/lib/haptics', () => ({ haptic: { tap: () => undefined } }));
vi.mock('@/lib/use-credits', () => ({
  useCredits: () => ({ total: 1, isLoading: false }),
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-linear-gradient', () => ({ LinearGradient: passthrough }));
vi.mock('expo-router', () => ({
  Link: passthrough,
  Stack: { Screen: () => null },
  router: { push: vi.fn() },
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock('@/app/(app)/(tabs)/_layout', () => ({ TAB_BAR_CLEARANCE: 0 }));
vi.mock('@/components/app-dialog', () => ({
  AppDialog: () => null,
  useAppDialog: () => ({ show: () => undefined, dialogProps: {} }),
}));
vi.mock('@/components/contact-photo', () => ({ ContactPhoto: () => null }));
vi.mock('@/components/copilot-tour', () => ({ TourTarget: passthrough }));
vi.mock('@/components/motion', () => ({
  EnterRow: passthrough,
  PressScale: passthrough,
}));
vi.mock('@/components/notification-bell', () => ({
  NotificationBell: () => null,
}));
vi.mock('@/components/setup-checklist', () => ({ SetupChecklist: () => null }));
vi.mock('@/components/swipe-row', () => ({ SwipeRow: passthrough }));
vi.mock('@/components/undo-bar', () => ({
  useUndoBar: () => ({ show: () => undefined, element: null }),
}));

let InboxScreen: ComponentType;
let persistOptions: Omit<PersistQueryClientOptions, 'queryClient'>;

async function openApp() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  await persistQueryClientRestore({ queryClient, ...persistOptions });
  render(
    <QueryClientProvider client={queryClient}>
      <InboxScreen />
    </QueryClientProvider>
  );
  return async () => {
    await persistQueryClientSave({ queryClient, ...persistOptions });
    cleanup();
  };
}

async function searchInbox() {
  await screen.findByText('Fixture Adithi');
  fireEvent.change(screen.getByPlaceholderText(/search/i), {
    target: { value: TERM },
  });
  await screen.findByText(/Asked about the/);
}

beforeAll(async () => {
  const screenPath = '../mobile/app/(app)/(tabs)/index.tsx';
  const queryPath = '../mobile/lib/query.ts';
  ({ default: InboxScreen } = (await import(/* @vite-ignore */ screenPath)) as {
    default: ComponentType;
  });
  const query = await import(/* @vite-ignore */ queryPath);
  persistOptions = {
    persister: query.asyncStoragePersister,
    buster: query.queryCacheBuster,
    dehydrateOptions: { shouldDehydrateQuery: query.keepsOffline },
  };
}, 30_000);

beforeEach(() => {
  phone.storage.clear();
  phone.online = true;
  phone.messageSearches = 0;
});
afterEach(cleanup);

it('[INB-077] repeats a search from the saved cache after a restart', async () => {
  const closeApp = await openApp();
  await searchInbox();
  expect(phone.messageSearches).toBe(1);
  await closeApp();
  expect(phone.storage.get(CACHE_KEY)).toContain('"inbox-message-search"');

  phone.online = false;
  await openApp();
  await searchInbox();
  expect(phone.messageSearches).toBe(1);
});

it('[INB-077] drops a cache saved by a build that stored the hits as {}', async () => {
  const savedAt = Date.now();
  const queryKey = ['inbox-message-search', 'acct-1', TERM, false];
  phone.storage.set(
    CACHE_KEY,
    JSON.stringify({
      buster: '3',
      timestamp: savedAt,
      clientState: {
        mutations: [],
        queries: [
          {
            queryKey,
            queryHash: JSON.stringify(queryKey),
            state: {
              data: {},
              dataUpdateCount: 1,
              dataUpdatedAt: savedAt,
              error: null,
              errorUpdateCount: 0,
              errorUpdatedAt: 0,
              fetchFailureCount: 0,
              fetchFailureReason: null,
              fetchMeta: null,
              isInvalidated: false,
              status: 'success',
              fetchStatus: 'idle',
            },
          },
        ],
      },
    })
  );
  await openApp();
  await searchInbox();
  expect(phone.messageSearches).toBe(1);
});
