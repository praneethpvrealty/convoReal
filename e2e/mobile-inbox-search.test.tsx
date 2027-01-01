import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

type Kind = 'inbox' | 'contacts' | 'messages' | 'rows';
type Request = {
  kind: Kind;
  term: string;
  resolve: (data: unknown[]) => void;
  reject: () => void;
};

const net = vi.hoisted(() => ({ requests: [] as unknown[] }));
const requests = net.requests as Request[];

const passthrough = ({ children }: { children?: ReactNode }) => children;

vi.mock('@/lib/supabase', () => {
  const send = (kind: string, term: string) =>
    new Promise((done) =>
      net.requests.push({
        kind,
        term,
        resolve: (data: unknown[]) => done({ data, error: null }),
        reject: () => done({ data: null, error: new Error('offline') }),
      })
    );
  const from = () => {
    const calls: [string, unknown[]][] = [];
    const query: Record<string, unknown> = {};
    for (const method of [
      'select',
      'eq',
      'neq',
      'gt',
      'lt',
      'is',
      'in',
      'not',
      'or',
      'order',
      'limit',
      'range',
    ]) {
      query[method] = (...args: unknown[]) => {
        calls.push([method, args]);
        return query;
      };
    }
    query.then = (
      onFulfilled: (value: unknown) => unknown,
      onRejected?: (reason: unknown) => unknown
    ) => {
      const or = calls.find(([method]) => method === 'or')?.[1];
      const kind = !or ? 'inbox' : or[1] ? 'contacts' : 'rows';
      return send(kind, String(or?.[0] ?? '')).then(onFulfilled, onRejected);
    };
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
      rpc: (_name: string, args: { p_query?: string }) =>
        send('messages', args.p_query ?? ''),
      channel: () => channel,
      removeChannel: () => undefined,
    },
  };
});
vi.mock('@/lib/query', () => ({
  queryClient: { invalidateQueries: () => undefined },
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
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: async () => undefined },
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
vi.mock('@/components/ui', async (original) => ({
  ...(await original<object>()),
  ConversationSkeleton: () => <div data-testid="loading-row" />,
}));
vi.mock('@/components/undo-bar', () => ({
  useUndoBar: () => ({ show: () => undefined, element: null }),
}));

const DEBOUNCE_MS = 250;
const NAMES = ['Fixture Adithi', 'Fixture Naveen'];
const INBOX = NAMES.join('+');

const conversation = (id: string, name: string) => ({
  id,
  account_id: 'acct-1',
  contact_id: `contact-${id}`,
  status: 'open',
  unread_count: 0,
  is_archived: false,
  last_message_at: '2026-10-03T10:00:00.000Z',
  last_message_text: 'Synthetic note',
  contact: { id: `contact-${id}`, name, phone: '+10000000001' },
});

const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

const request = (kind: Kind, term = '') => {
  const match = requests.findLast(
    (entry) => entry.kind === kind && entry.term.includes(term)
  );
  if (!match) throw new Error(`no ${kind} request for ${term}`);
  return match;
};

const answer = async (kind: Kind, term: string, data: unknown[] = []) => {
  request(kind, term).resolve(data);
  await pass(1);
};

const fail = async (kind: Kind, term: string) => {
  request(kind, term).reject();
  await pass(1);
};

const shown = () =>
  [
    ...[...NAMES, 'No matches', 'Could not load your inbox'].filter((text) =>
      screen.queryByText(text)
    ),
    ...(screen.queryAllByTestId('loading-row').length ? ['loading'] : []),
  ].join('+');

const type = (value: string) =>
  fireEvent.change(screen.getByPlaceholderText(/search/i), {
    target: { value },
  });

let InboxScreen: ComponentType;

async function openInbox() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <InboxScreen />
    </QueryClientProvider>
  );
  await pass(1);
  await answer('inbox', '', [
    conversation('c1', NAMES[0]),
    conversation('c2', NAMES[1]),
  ]);
  expect(shown()).toBe(INBOX);
}

async function searchForNothing() {
  type('zzskydivecheck');
  await pass(DEBOUNCE_MS);
}

describe('[INB-076] the mobile inbox when a search answers late or fails', () => {
  beforeAll(async () => {
    const screenPath = '../mobile/app/(app)/(tabs)/index.tsx';
    ({ default: InboxScreen } = (await import(
      /* @vite-ignore */ screenPath
    )) as { default: ComponentType });
  }, 30_000);

  beforeEach(() => {
    requests.length = 0;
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
  ] as const)('ignores a replaced search that %s %s', async (outcome, when) => {
    const late = async (expected: string) => {
      await answer('messages', 'navee');
      if (outcome === 'answers')
        await answer('contacts', 'navee', [{ id: 'c2' }]);
      else await fail('contacts', 'navee');
      expect(shown()).toBe(expected);
    };
    await openInbox();
    type('navee');
    await pass(DEBOUNCE_MS);
    await searchForNothing();
    expect(shown()).toBe('loading');
    if (when === 'while the new one runs') await late('loading');
    await answer('messages', 'zzskydivecheck');
    await answer('contacts', 'zzskydivecheck');
    expect(shown()).toBe('loading');
    await answer('rows', 'zzskydivecheck');
    expect(shown()).toBe('No matches');
    if (when === 'after the new one is done') await late('No matches');
  });

  it.each(['answers', 'fails'] as const)(
    'keeps the inbox when a search %s just after the box is cleared',
    async (outcome) => {
      await openInbox();
      await searchForNothing();
      await answer('messages', 'zzskydivecheck');
      await answer('contacts', 'zzskydivecheck');
      type('');
      expect(shown()).toBe(INBOX);

      if (outcome === 'answers') await answer('rows', 'zzskydivecheck');
      else await fail('rows', 'zzskydivecheck');
      expect(shown()).toBe(INBOX);
      await pass(DEBOUNCE_MS);
      expect(shown()).toBe(INBOX);
    }
  );

  it.each(['messages', 'contacts', 'rows'] as const)(
    'goes from loading to an error when the %s request fails, and Retry finishes the search',
    async (kind) => {
      await openInbox();
      await searchForNothing();
      expect(shown()).toBe('loading');
      for (const step of ['messages', 'contacts', 'rows'] as const) {
        if (step === kind) break;
        await answer(step, 'zzskydivecheck');
      }
      expect(shown()).toBe('loading');
      await fail(kind, 'zzskydivecheck');
      expect(shown()).toBe('Could not load your inbox');

      fireEvent.click(screen.getByLabelText('Retry'));
      await pass(1);
      await answer('messages', 'zzskydivecheck');
      await answer('contacts', 'zzskydivecheck');
      await answer('rows', 'zzskydivecheck');
      expect(shown()).toBe('No matches');
    }
  );

  it('returns to the inbox at once when a failed search is cleared', async () => {
    await openInbox();
    await searchForNothing();
    await fail('contacts', 'zzskydivecheck');
    expect(shown()).toBe('Could not load your inbox');
    type('');
    expect(shown()).toBe(INBOX);
  });
});
