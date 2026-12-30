// @vitest-environment happy-dom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CopilotActionProposal, CopilotAnswer } from '@/lib/copilot';
import {
  EVENT_TIME_CHOICES,
  type CopilotCommandField,
  type CopilotEventCard,
} from '@shared/lib/copilot/commands';

// The real sheet, card, API client and shared rules run here. Everything
// that leaves the process (network, database, native modules) is a mock,
// and every name, number and id below is made up.
const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  rows: [] as unknown[],
  searchError: null as unknown,
  filters: [] as unknown[][],
  picked: null as Date | null,
  pickerValue: null as Date | null,
  os: 'ios',
}));

vi.mock('react-native', async () => {
  // @ts-expect-error -- the package ships no types
  const web = await import('react-native-web');
  return {
    ...web,
    Platform: {
      ...web.Platform,
      get OS() {
        return mocks.os;
      },
    },
  };
});
vi.mock('@react-native-community/datetimepicker', () => ({
  default: ({
    value,
    mode,
    onValueChange,
    onDismiss,
  }: {
    value: Date;
    mode: string;
    onValueChange: (event: unknown, date: Date) => void;
    onDismiss?: () => void;
  }) => {
    mocks.pickerValue = value;
    return (
      <>
        <button onClick={() => onValueChange({}, mocks.picked!)}>
          {`Pick ${mode}`}
        </button>
        {onDismiss ? <button onClick={onDismiss}>Dismiss</button> : null}
      </>
    );
  },
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-audio', () => ({
  RecordingPresets: {},
  useAudioRecorder: () => ({ stop: async () => {} }),
  requestRecordingPermissionsAsync: vi.fn(),
  setAudioModeAsync: vi.fn(),
}));
vi.mock('expo-clipboard', () => ({}));
vi.mock('expo-file-system', () => ({ File: class {} }));
vi.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock('expo-router', () => ({
  router: { push: vi.fn() },
  usePathname: () => '/',
}));
vi.mock('@/components/contact-photo', () => ({ ContactPhoto: () => null }));
vi.mock('@/components/copilot-entity-picker', () => ({
  CopilotEntityPicker: () => null,
}));
vi.mock('@/components/copilot-tour', () => ({ TourBodyText: () => null }));
vi.mock('@/components/device-contact-picker-sheet', () => ({
  DeviceContactPickerSheet: () => null,
}));
vi.mock('@/components/sheet', () => ({
  // Like the native modal: a closed sheet renders nothing.
  BottomSheet: ({
    visible,
    children,
  }: {
    visible: boolean;
    children: ReactNode;
  }) => (visible ? children : null),
  sheetScrollArea: {},
}));
vi.mock('@/lib/api', () => ({
  apiFetch: mocks.apiFetch,
  ApiError: class extends Error {},
}));
vi.mock('@/lib/auth-store', () => ({
  useAuthStore: (select: (state: unknown) => unknown) =>
    select({ session: null, profile: { account_id: 'account-test' } }),
}));
vi.mock('@/lib/contact-photo', () => ({ importDeviceContactPhoto: vi.fn() }));
vi.mock('@/lib/copilot-links', () => ({ openCopilotDesktopWeb: vi.fn() }));
vi.mock('@/lib/copilot-tours', () => ({ MOBILE_TOURS: [] }));
vi.mock('@/lib/haptics', () => ({
  haptic: { tap: vi.fn(), send: vi.fn(), success: vi.fn(), warn: vi.fn() },
}));
vi.mock('@/lib/help-centre', () => ({ openHelpCentre: vi.fn() }));
vi.mock('@/lib/query', () => ({
  queryClient: { invalidateQueries: vi.fn(async () => {}) },
}));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: (...filter: unknown[]) => {
          mocks.filters.push([table, ...filter]);
          return query;
        },
        or: () => query,
        limit: async () => ({ data: mocks.rows, error: mocks.searchError }),
        maybeSingle: async () => ({ data: null, error: null }),
      };
      return query;
    },
  },
}));
vi.mock('@/lib/theme', () => {
  const colors = new Proxy({}, { get: () => '#111111' });
  const fonts = new Proxy({}, { get: () => 'System' });
  const type = new Proxy({}, { get: () => ({}) });
  return {
    useTheme: () => ({ colors, fonts, type, dark: false }),
    useBrandGradient: () => ['#111111', '#222222'],
    fonts,
    radius: { sm: 10, md: 14, lg: 20, xl: 26, full: 999 },
    spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
    shadows: new Proxy({}, { get: () => ({}) }),
  };
});
vi.mock('@/lib/use-t', () => ({ useT: () => (key: string) => key }));

import { CopilotSheet } from './copilot-sheet';

const CARD_ID = '33333333-3333-4333-8333-333333333333';
const CONTACT_ID = '11111111-1111-4111-8111-111111111111';

type Card = Extract<CopilotActionProposal, { fields: unknown }>;

function card(over: Partial<CopilotEventCard> = {}, type = 'create_event') {
  const event: CopilotEventCard = {
    title: 'Sample discussion',
    date: '2030-01-08',
    time: '10:00',
    timeAssumed: false,
    contactId: null,
    unmatchedName: null,
    suggestions: [],
    location: null,
    ...over,
  };
  const row = (
    label: string,
    value: string | null,
    edit: CopilotCommandField['edit']
  ) => (value ? [{ label, value, edit }] : []);
  return {
    id: CARD_ID,
    type,
    title: 'Add this meeting to the calendar?',
    description: 'Nothing is saved until you confirm.',
    confirmLabel: event.timeAssumed ? 'Add at 10:00 am' : 'Add to calendar',
    fields: [
      ...row('What', event.title, 'title'),
      ...row('When', event.date && `${event.date} ${event.time}`, 'when'),
      ...row(
        'With',
        event.contactId ? 'Linked Person' : event.unmatchedName,
        'person'
      ),
      ...row('Where', event.location, 'place'),
    ],
    event,
  } as Card;
}

const untimed = () => card({ timeAssumed: true });
const unmatched = (suggestions: CopilotEventCard['suggestions'] = []) =>
  card({ unmatchedName: 'Testname', suggestions });

/** What the server answers to an edit and to a confirm or cancel. */
let edited: () => Promise<unknown>;
let decided: () => Promise<unknown>;

const requests = (method: string, path = '/api/copilot/actions') =>
  mocks.apiFetch.mock.calls
    .filter(([url, init]) => url === path && init?.method === method)
    .map(([, init]) => JSON.parse(init.body));
const changes = () => requests('PATCH').map((body) => body.changes);

function sheet(action: Card, visible = true, more: Card[] = []) {
  const answer: CopilotAnswer = {
    reply: 'Here it is',
    coverage: 'full',
    ...(more.length ? { actions: [action, ...more] } : { action }),
  };
  return (
    <CopilotSheet
      visible={visible}
      onClose={() => {}}
      onStartTour={() => {}}
      onStartLive={() => {}}
      handoff={handoffFor(action, answer)}
      onHandoffTaken={() => {}}
    />
  );
}
/** One handoff per card, so a re-render does not deliver it again. */
const handoffs = new Map<Card, { message: string; answer: CopilotAnswer }>();
function handoffFor(action: Card, answer: CopilotAnswer) {
  if (!handoffs.has(action)) {
    handoffs.set(action, { message: 'Sample request', answer });
  }
  return handoffs.get(action)!;
}
function show(action: Card, more: Card[] = []) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(sheet(action, true, more), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const isOff = (name: string | RegExp) =>
  button(name).getAttribute('aria-disabled') === 'true';
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  mocks.rows = [];
  mocks.searchError = null;
  mocks.filters = [];
  mocks.os = 'ios';
  handoffs.clear();
  edited = async () => ({ data: card() });
  decided = async () => ({ data: { status: 'confirmed' } });
  mocks.apiFetch.mockReset().mockImplementation(async (path, init) => {
    if (path === '/api/copilot/actions' && init?.method === 'PATCH') {
      return edited();
    }
    if (path === '/api/copilot/actions' && init?.method === 'POST') {
      return decided();
    }
    if (path === '/api/contacts') return { id: CONTACT_ID };
    return { data: {} };
  });
});
afterEach(cleanup);

describe('meeting card: time', () => {
  it('[CPL-055] asks for a time that was not mentioned and names the default on the button', () => {
    show(untimed());
    expect(screen.getByText('What time?')).toBeTruthy();
    expect(button('Add at 10:00 am')).toBeTruthy();
    expect(requests('PATCH')).toEqual([]);
    expect(requests('POST')).toEqual([]);
  });

  it.each(EVENT_TIME_CHOICES)(
    '[CPL-055] $label is stored on the card, not in the calendar',
    async ({ time, label }) => {
      edited = async () => ({ data: card({ time }) });
      show(untimed());
      press(label);
      await waitFor(() => expect(button('Add to calendar')).toBeTruthy());
      expect(requests('PATCH')).toEqual([
        {
          actionId: CARD_ID,
          type: 'create_event',
          platform: 'mobile',
          changes: { time },
        },
      ]);
      expect(screen.queryByText('What time?')).toBeNull();
      expect(requests('POST')).toEqual([]);
    }
  );

  it('[CPL-055] a to-do asks too, and a stated time is not questioned', () => {
    show(card({ timeAssumed: true }, 'create_task'));
    expect(screen.getByText('What time?')).toBeTruthy();
    cleanup();
    show(card());
    expect(screen.queryByText('What time?')).toBeNull();
  });

  it('[CPL-055] Other time sends the wall-clock time picked on an iPhone', async () => {
    mocks.picked = new Date(2030, 0, 8, 17, 45);
    show(untimed());
    press('Other time');
    press('Time: Pick a time');
    press('Pick time');
    press('Done');
    press('Update card');
    await waitFor(() =>
      expect(changes()).toEqual([{ date: '2030-01-08', time: '17:45' }])
    );
  });

  it('[CPL-055] opens the picker on the time the card shows, whatever the phone time zone', () => {
    show(card({ time: '17:30' }));
    press('Change When: 2030-01-08 17:30');
    press(/^Time:/);
    expect([
      mocks.pickerValue?.getDate(),
      mocks.pickerValue?.getHours(),
      mocks.pickerValue?.getMinutes(),
    ]).toEqual([8, 17, 30]);
  });

  it('[CPL-055] a dismissed Android picker changes nothing, and a new day alone claims no time', async () => {
    mocks.os = 'android';
    mocks.picked = new Date(2030, 0, 9, 10, 0);
    show(untimed());
    press('Other time');
    press('Time: Pick a time');
    press('Dismiss');
    expect(button('Time: Pick a time')).toBeTruthy();
    press(/^Date:/);
    press('Pick date');
    press('Update card');
    await waitFor(() => expect(changes()).toEqual([{ date: '2030-01-09' }]));
  });
});

describe('meeting card: contact', () => {
  it('[CPL-056] links a suggested contact only when it is tapped', async () => {
    edited = async () => ({ data: card({ contactId: CONTACT_ID }) });
    show(
      unmatched([
        { id: CONTACT_ID, name: 'Testname One', detail: 'Number ends 0001' },
        { id: 'other', name: 'Testname Two' },
      ])
    );
    expect(screen.getByText('Did you mean?')).toBeTruthy();
    expect(requests('PATCH')).toEqual([]);
    press('Testname One · Number ends 0001');
    await waitFor(() =>
      expect(button('Change With: Linked Person')).toBeTruthy()
    );
    expect(changes()).toEqual([{ contactId: CONTACT_ID }]);
    expect(screen.queryByText('Did you mean?')).toBeNull();
  });

  it('[CPL-056] with no close match, searches live contacts of this workspace', async () => {
    mocks.rows = [
      { id: CONTACT_ID, name: 'Testname Found', phone: null, name_tag: 'Tag' },
    ];
    show(unmatched());
    expect(screen.getByText('Who is Testname?')).toBeTruthy();
    press('Search or add');
    fireEvent.click(
      await screen.findByRole('button', { name: 'Testname Found · Tag' })
    );
    await waitFor(() => expect(changes()).toEqual([{ contactId: CONTACT_ID }]));
    expect(mocks.filters).toContainEqual([
      'contacts',
      'account_id',
      'account-test',
    ]);
    expect(mocks.filters).toContainEqual(['contacts', 'is_merged', false]);
  });

  it('[CPL-056] says when a search finds nobody or fails', async () => {
    show(unmatched());
    press('Search or add');
    expect(await screen.findByText('No saved contact matches.')).toBeTruthy();
    cleanup();
    mocks.searchError = new Error('offline');
    show(unmatched());
    press('Search or add');
    expect(await screen.findByText('Could not search contacts.')).toBeTruthy();
  });

  it('[CPL-056] adds a new contact and links it', async () => {
    show(unmatched());
    press('Search or add');
    press('Add “Testname” as a new contact');
    fireEvent.change(screen.getByPlaceholderText(/^Phone/), {
      target: { value: '9000000001' },
    });
    press('Add contact');
    await waitFor(() => expect(changes()).toEqual([{ contactId: CONTACT_ID }]));
    expect(requests('POST', '/api/contacts')).toHaveLength(1);
    expect(requests('POST')).toEqual([]);
  });

  it('[CPL-056] removes the person from the card', async () => {
    show(card({ contactId: CONTACT_ID }));
    press('Change With: Linked Person');
    press('Remove person');
    await waitFor(() => expect(changes()).toEqual([{ contactId: null }]));
  });
});

describe('meeting card: editing and errors', () => {
  it('[CPL-057] changes the title in place and refuses a blank one', async () => {
    edited = async () => ({ data: card({ title: 'New title' }) });
    show(card());
    press('Change What: Sample discussion');
    type('What', '   ');
    expect(isOff('Update card')).toBe(true);
    type('What', '  New title ');
    press('Update card');
    await waitFor(() => expect(button('Change What: New title')).toBeTruthy());
    expect(changes()).toEqual([{ title: 'New title' }]);
  });

  it('[CPL-057] adds a missing place and clears an existing one', async () => {
    edited = async () => ({ data: card({ location: 'Test Street' }) });
    show(card());
    press('Add place');
    type('Where', 'Test Street');
    press('Update card');
    await waitFor(() =>
      expect(button('Change Where: Test Street')).toBeTruthy()
    );
    press('Change Where: Test Street');
    type('Where', '');
    press('Update card');
    await waitFor(() =>
      expect(changes()).toEqual([
        { location: 'Test Street' },
        { location: null },
      ])
    );
  });

  it('[CPL-057] Back leaves the card as it was and lets it be confirmed', () => {
    show(card());
    press('Change What: Sample discussion');
    type('What', 'Dropped');
    press('Back');
    expect(button('Change What: Sample discussion')).toBeTruthy();
    expect(isOff('Add to calendar')).toBe(false);
    expect(requests('PATCH')).toEqual([]);
  });

  it('[CPL-057] a refused change keeps what was typed, holds confirm and can be retried', async () => {
    edited = async () => {
      throw new Error('This card just changed. Please try again.');
    };
    show(card());
    press('Change What: Sample discussion');
    type('What', 'New title');
    press('Update card');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'This card just changed. Please try again.'
    );
    expect(screen.getByLabelText('What')).toHaveProperty('value', 'New title');
    await waitFor(() => expect(isOff('Update card')).toBe(false));
    expect(isOff('Add to calendar')).toBe(true);

    edited = async () => ({ data: card({ title: 'New title' }) });
    press('Update card');
    await waitFor(() => expect(button('Change What: New title')).toBeTruthy());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(isOff('Add to calendar')).toBe(false);
  });

  it('[CPL-057] a failed time choice says so plainly and keeps asking', async () => {
    edited = async () => {
      throw new Error('Network request failed');
    };
    show(untimed());
    press('5 pm');
    expect((await screen.findByRole('alert')).textContent).toMatch(
      /check your connection/
    );
    expect(screen.getByText('What time?')).toBeTruthy();
    expect(button('Add at 10:00 am')).toBeTruthy();
  });

  it('[CPL-057] sends one change for a double tap and holds confirm until it lands', async () => {
    const pending = deferred();
    edited = () => pending.promise;
    show(untimed());
    press('5 pm');
    press('3 pm');
    press('Add at 10:00 am');
    expect(isOff('Add at 10:00 am')).toBe(true);
    expect(changes()).toEqual([{ time: '17:00' }]);
    expect(requests('POST')).toEqual([]);
    pending.resolve({ data: card({ time: '17:00' }) });
    await waitFor(() => expect(isOff('Add to calendar')).toBe(false));
  });

  it('[CPL-057] closing the Helper with an editor open does not leave confirm stuck', async () => {
    const action = card();
    const view = show(action);
    press('Change What: Sample discussion');
    expect(isOff('Add to calendar')).toBe(true);
    view.rerender(sheet(action, false));
    view.rerender(sheet(action, true));
    expect(button('Change What: Sample discussion')).toBeTruthy();
    expect(isOff('Add to calendar')).toBe(false);
  });

  it('[CPL-057] a change that fails after the Helper closed does not leave confirm stuck', async () => {
    const pending = deferred();
    edited = () => pending.promise;
    const action = card();
    const view = show(action);
    press('Change What: Sample discussion');
    type('What', 'New title');
    press('Update card');
    view.rerender(sheet(action, false));
    pending.reject(new Error('Network request failed'));
    await pending.promise.catch(() => {});
    await new Promise((done) => setTimeout(done, 0));
    view.rerender(sheet(action, true));
    expect(isOff('Add to calendar')).toBe(false);
  });
});

describe('meeting card: explicit confirmation', () => {
  it('[CPL-009] saves only when confirm is tapped, once, without sending card contents', async () => {
    const pending = deferred();
    decided = () => pending.promise;
    show(card());
    expect(requests('POST')).toEqual([]);
    press('Add to calendar');
    press('Add to calendar');
    expect(requests('POST')).toEqual([
      {
        actionId: CARD_ID,
        type: 'create_event',
        platform: 'mobile',
        decision: 'confirm',
      },
    ]);
    pending.resolve({ data: { status: 'confirmed' } });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Add to calendar' })).toBe(
        null
      )
    );
    expect(screen.queryByRole('button', { name: /^Change / })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add place' })).toBeNull();
  });

  it('[CPL-009] two cards from one request are edited and confirmed separately', async () => {
    const second = {
      ...card({ title: 'Second item' }),
      id: '44444444-4444-4444-8444-444444444444',
      confirmLabel: 'Add second',
    } as Card;
    show(card(), [second]);
    press('Change What: Second item');
    expect(isOff('Add second')).toBe(true);
    expect(isOff('Add to calendar')).toBe(false);
    press('Add to calendar');
    await waitFor(() =>
      expect(requests('POST').map((body) => body.actionId)).toEqual([CARD_ID])
    );
    expect(button('Add second')).toBeTruthy();
  });

  it('[CPL-009] a failed confirm explains itself, saves nothing more by itself and can be retried', async () => {
    decided = async () => {
      throw new Error('This card has expired. Ask again to redo it.');
    };
    show(card());
    press('Add to calendar');
    expect(
      await screen.findByText('This card has expired. Ask again to redo it.')
    ).toBeTruthy();
    expect(requests('POST')).toHaveLength(1);
    expect(button('Change What: Sample discussion')).toBeTruthy();
    decided = async () => ({ data: { status: 'confirmed' } });
    press('Try again');
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    );
    expect(requests('POST')).toHaveLength(2);
  });

  it('[CPL-057] a stored change clears an old failure, a refused one keeps it', async () => {
    const failure = 'Could not save this card.';
    decided = async () => {
      throw new Error(failure);
    };
    edited = async () => {
      throw new Error('Refused');
    };
    show(card());
    press('Add to calendar');
    await screen.findByText(failure);
    press('Change What: Sample discussion');
    type('What', 'New title');
    press('Update card');
    await screen.findByRole('alert');
    expect(screen.getByText(failure)).toBeTruthy();

    edited = async () => ({ data: card({ title: 'New title' }) });
    await waitFor(() => expect(isOff('Update card')).toBe(false));
    press('Update card');
    await waitFor(() => expect(button('Add to calendar')).toBeTruthy());
    expect(screen.queryByText(failure)).toBeNull();
    expect(requests('POST')).toHaveLength(1);
  });

  it('[CPL-055] still names the assumed time after a failed confirm', async () => {
    decided = async () => {
      throw new Error('Could not save this card.');
    };
    show(untimed());
    press('Add at 10:00 am');
    await screen.findByText('Could not save this card.');
    expect(button('Add at 10:00 am')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('[CPL-057] a change that lands after the card was saved does not reopen it', async () => {
    const pending = deferred();
    edited = () => pending.promise;
    const action = card();
    const view = show(action);
    press('Change What: Sample discussion');
    press('Update card');
    view.rerender(sheet(action, false));
    view.rerender(sheet(action, true));
    press('Add to calendar');
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Add to calendar' })).toBe(
        null
      )
    );
    pending.resolve({ data: card({ title: 'Late title' }) });
    await screen.findByText('Late title');
    expect(
      screen.queryByRole('button', { name: 'Add to calendar' })
    ).toBeNull();
    expect(screen.queryByRole('button', { name: /^Change / })).toBeNull();
  });

  it('[CPL-009] cancel never confirms and closes the card to changes', async () => {
    show(untimed());
    press('common.cancel');
    expect(
      await screen.findByText('Cancelled — nothing changed.')
    ).toBeTruthy();
    expect(requests('POST').map((body) => body.decision)).toEqual(['cancel']);
    expect(screen.queryByText('What time?')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Add/ })).toBeNull();
  });
});
