// @vitest-environment happy-dom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CopilotLive } from './copilot-live';
import { LiveFollowUp } from './live-follow-up';
import { encodeLiveEvent, type LiveEvent } from '@/lib/copilot/live/protocol';
import {
  clearBroadcastPrefill,
  pendingBroadcastPrefill,
} from '@/lib/broadcasts/prefill';
import { takeGreetingCompose } from '@/lib/greetings/live-compose';

const push = vi.fn();
const stopLive = vi.fn();
const openPanel = vi.fn();
const handAnswer = vi.fn();
const reloadLiveResults = vi.fn();
const saved = vi.hoisted(() => ({ state: 'ready' }));

const { contactRead } = vi.hoisted(() => ({ contactRead: vi.fn() }));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: contactRead }) }),
    }),
  }),
}));
vi.mock('@/components/contacts/log-call-prompt', () => ({
  LogCallPrompt: ({
    dial,
  }: {
    dial: { name?: string | null; phone: string } | null;
  }) => (dial ? <p>{`Log this call? ${dial.name} ${dial.phone}`}</p> : null),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/pipelines',
}));

vi.mock('./copilot-context', async () => {
  const React = await import('react');
  const { editLiveResults, rememberLiveResult } =
    await import('@/lib/copilot/live/results');
  return {
    useCopilot: () => {
      const [liveResults, setLiveResults] = React.useState<
        import('@/lib/copilot/live/results').LiveResultEntry[]
      >([]);
      const addLiveResult = React.useCallback(
        (entry: import('@/lib/copilot/live/results').LiveResultEntry) =>
          setLiveResults((entries) => rememberLiveResult(entries, entry)),
        []
      );
      const editLiveResult = React.useCallback(
        (edit: Parameters<typeof editLiveResults>[1]) =>
          setLiveResults((entries) => editLiveResults(entries, edit)),
        []
      );
      return {
        stopLive,
        openPanel,
        handAnswer,
        liveResults,
        addLiveResult,
        editLiveResult,
        clearLiveResults: async () => setLiveResults([]),
        reloadLiveResults,
        liveResultsState: saved.state,
      };
    },
  };
});

function respondWith(events: LiveEvent[]) {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    body: null,
    text: async () => events.map(encodeLiveEvent).join(''),
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function renderLive(
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
) {
  return render(
    <QueryClientProvider client={client}>
      <CopilotLive />
    </QueryClientProvider>
  );
}

function shareWithoutAPerson() {
  fireEvent.click(screen.getByRole('button', { name: 'Share' }));
  fireEvent.click(
    screen.getByRole('button', { name: 'Share without choosing a person' })
  );
}

function typeTask(text: string) {
  const input = screen.getByLabelText('Task for the Helper');
  fireEvent.change(input, { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send task' }));
}

describe('CopilotLive', () => {
  beforeEach(() => {
    push.mockClear();
    stopLive.mockClear();
    openPanel.mockClear();
    handAnswer.mockClear();
    window.localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('[CPL-022] falls back to typing when the browser has no microphone support', async () => {
    renderLive();
    expect(await screen.findByLabelText('Task for the Helper')).toBeTruthy();
    expect(screen.getByText(/Voice is not supported/)).toBeTruthy();
  });

  it('[CPL-030] runs the task again about the record the member taps', async () => {
    const listing = '99999999-9999-4999-8999-999999999999';
    const fetchMock = respondWith([
      {
        type: 'result',
        result: {
          title: 'Which listing did you mean?',
          groups: [
            {
              items: [
                {
                  label: 'Plot in Duo South County',
                  navigateTo: '/inventory?propertyId=p1',
                  ref: { entity: 'properties', id: listing },
                },
              ],
            },
          ],
          notes: ['Tap one and I will carry on with it.'],
          pick: { task: 'Share the Duo City property with Ramesh' },
        },
      },
      { type: 'done' },
    ]);
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('Share the Duo City property with Ramesh');
    fireEvent.click(await screen.findByText('Plot in Duo South County'));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const [, init] = fetchMock.mock.calls[1] as unknown as [
      string,
      { body: string },
    ];
    const sent = JSON.parse(init.body);
    expect(sent.message).toBe('Share the Duo City property with Ramesh');
    expect(sent.picked).toEqual({ entity: 'properties', id: listing });
    expect(sent.screen).toBeUndefined();
    expect(push).not.toHaveBeenCalled();
  });

  it('[CPL-052] creates the draft invoice only when the button is pressed', async () => {
    const invoice = { contactId: 'c1', percent: 1, value: 80000000 };
    const events: LiveEvent[] = [
      {
        type: 'result',
        result: {
          title: 'Invoice draft for Ravi',
          groups: [],
          notes: [],
          invoice,
        },
      },
      { type: 'done' },
    ];
    const fetchMock = vi.fn(async (...[input]: [unknown, RequestInit?]) =>
      String(input).endsWith('/live/invoice')
        ? {
            ok: true,
            json: async () => ({
              data: { navigateTo: '/deals/d1?tab=invoices&invoice=i1' },
            }),
          }
        : {
            ok: true,
            status: 200,
            body: null,
            text: async () => events.map(encodeLiveEvent).join(''),
          }
    );
    vi.stubGlobal('fetch', fetchMock);
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('Raise an invoice for Ravi');
    const button = await screen.findByRole('button', {
      name: 'Create draft invoice',
    });
    const made = () =>
      fetchMock.mock.calls.filter(([url]) =>
        String(url).endsWith('/live/invoice')
      );
    expect(made()).toHaveLength(0);
    fireEvent.click(button);
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith('/deals/d1?tab=invoices&invoice=i1')
    );
    expect(made()).toHaveLength(1);
    expect(JSON.parse(String(made()[0][1]?.body))).toEqual({
      invoice,
      source: 'web',
    });
  });

  it('[CPL-029] opens a prepared broadcast in the composer without sending it', async () => {
    const contact = '00000000-0000-4000-8000-000000000001';
    const fetchMock = respondWith([
      {
        type: 'result',
        result: {
          title: 'Broadcast to 1 person',
          summary: 'Draft: “Still keen on Duo South County?”',
          groups: [],
          notes: ['Nothing has been sent.'],
          broadcast: {
            name: 'Check in',
            message: 'Still keen on Duo South County?',
            contactIds: [contact],
          },
        },
      },
      { type: 'done' },
    ]);
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('Broadcast a check-in to everyone interested in Duo City');
    fireEvent.click(
      await screen.findByRole('button', { name: 'Review and send' })
    );

    expect(push).toHaveBeenCalledWith('/broadcasts/new');
    const offered = pendingBroadcastPrefill();
    expect(offered).toEqual({
      name: 'Check in',
      message: 'Still keen on Duo South County?',
      contactIds: [contact],
    });
    clearBroadcastPrefill(offered!);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(handAnswer).not.toHaveBeenCalled();
  });

  const PEOPLE = ['Asha', 'Bala', 'Charu', 'Dev'].map((label, index) => ({
    label,
    subtitle: 'Buyer · Enquired',
    navigateTo: `/contacts?contactId=${label}`,
    ref: {
      entity: 'contacts',
      id: `00000000-0000-4000-8000-00000000000${index}`,
    },
  }));

  it('[CPL-043] shows everyone with the reason, and sends to exactly the people ticked', async () => {
    respondWith([
      {
        type: 'result',
        result: {
          title: 'Broadcast to 2 people',
          summary: 'I left out 1 agent.',
          groups: [
            {
              heading: 'Who gets it',
              items: PEOPLE.slice(0, 2).map((item) => ({
                ...item,
                tick: true,
              })),
            },
            {
              heading: 'Weaker matches, not ticked',
              items: [{ ...PEOPLE[2], tick: false }],
            },
            { heading: 'Left out', items: [PEOPLE[3]] },
          ],
          notes: [],
          broadcast: {
            name: 'Check in',
            message: 'Hello',
            contactIds: PEOPLE.slice(0, 2).map((item) => item.ref.id),
          },
        },
      },
      { type: 'done' },
    ]);
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('Message all the buyers of Meridian Park');
    const box = async (name: string) =>
      (await screen.findByRole('checkbox', { name })) as HTMLElement;
    expect((await box('Asha')).getAttribute('aria-checked')).toBe('true');
    expect((await box('Charu')).getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByRole('checkbox', { name: 'Dev' })).toBeNull();
    expect(screen.getByText('Dev')).toBeTruthy();

    fireEvent.click(await box('Asha'));
    fireEvent.click(await box('Charu'));
    expect(screen.getByText('Broadcast to 2 people')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Review and send' }));
    const offered = pendingBroadcastPrefill();
    expect(offered?.contactIds).toEqual([PEOPLE[1].ref.id, PEOPLE[2].ref.id]);
    clearBroadcastPrefill(offered!);
  });

  it('[CPL-044] opens one chat at a time in the member’s own WhatsApp and records it only when they say it was sent', async () => {
    const events: LiveEvent[] = [
      {
        type: 'result',
        result: {
          title: 'Message 2 people from your WhatsApp',
          groups: [
            {
              heading: 'Who gets it',
              items: PEOPLE.slice(0, 2).map((item) => ({
                ...item,
                tick: true,
              })),
            },
          ],
          notes: [],
          followUp: {
            broadcastId: 'b1',
            name: 'Harbour View update',
            message: 'The owner has agreed.',
            listing: { id: 'p1', title: 'Harbour View' },
          },
        },
      },
      { type: 'done' },
    ];
    const calls: Array<{ method: string; contact: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: { method: string; body: string }) => {
        if (url !== '/api/broadcasts/b1/personal') {
          return {
            ok: true,
            status: 200,
            body: null,
            text: async () => events.map(encodeLiveEvent).join(''),
          };
        }
        const contact = JSON.parse(init.body).contact_id;
        calls.push({ method: init.method, contact });
        return Response.json({
          data: { url: `https://wa.me/919800000001?text=${contact}` },
        });
      })
    );
    const tabs: Array<{ location: { href: string }; closed: boolean }> = [];
    vi.stubGlobal('open', () => {
      const tab = {
        location: { href: '' },
        opener: {},
        closed: false,
        close() {
          tab.closed = true;
        },
      };
      tabs.push(tab);
      return tab;
    });
    const [asha, bala] = PEOPLE.map((item) => item.ref.id);

    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('Send it from my personal WhatsApp to those it did not reach');
    fireEvent.click(
      await screen.findByRole('button', { name: 'Start in my WhatsApp' })
    );
    expect(calls).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Open Asha’s chat' }));
    const sentAsha = await screen.findByRole('button', {
      name: 'Sent. Open Bala’s chat',
    });
    expect(calls).toEqual([{ method: 'POST', contact: asha }]);
    expect(tabs[0].location.href).toContain(asha);

    fireEvent.click(sentAsha);
    await screen.findByRole('button', { name: 'Sent. Finish' });
    expect(calls.slice(1)).toEqual([
      { method: 'PATCH', contact: asha },
      { method: 'POST', contact: bala },
    ]);
    expect(tabs[1].location.href).toContain(bala);
    expect(
      screen.getByText('Message 1 person from your WhatsApp')
    ).toBeTruthy();
    expect(screen.getByText('Sent from your WhatsApp')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'I did not send it' }));
    expect(
      screen.getByText(/^1 sent from your WhatsApp, 1 skipped\./)
    ).toBeTruthy();
    expect(calls).toHaveLength(3);
  });

  it('[CPL-044] does not count a chat the browser blocked as opened', async () => {
    const onSent = vi.fn();
    vi.stubGlobal('open', () => null);
    const fetchMock = vi.fn(async () =>
      Response.json({ data: { url: 'https://wa.me/919800000001?text=Hi' } })
    );
    vi.stubGlobal('fetch', fetchMock);
    const followUp = { broadcastId: 'b1', name: 'Update', message: 'Hello' };
    render(
      <LiveFollowUp
        result={{
          title: '',
          notes: [],
          followUp,
          groups: [
            {
              items: PEOPLE.slice(0, 1).map((item) => ({
                ...item,
                tick: true,
              })),
            },
          ],
        }}
        followUp={followUp}
        onSent={onSent}
        onClose={() => {}}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Asha’s chat' }));
    const link = await screen.findByRole('link', { name: 'Open chat' });
    expect(screen.queryByRole('button', { name: /^Sent/ })).toBeNull();
    link.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(link);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Sent. Finish' })
    );
    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('[CPL-045] shows why the server opened no chat, and a skipped person is never recorded as sent', async () => {
    const onSent = vi.fn();
    const tab = { location: { href: '' }, opener: {}, close: vi.fn() };
    vi.stubGlobal('open', () => tab);
    const fetchMock = vi.fn<
      (url: string, init: { method: string }) => Promise<Response>
    >(async () =>
      Response.json(
        { error: 'WhatsApp is limiting messages to them.' },
        { status: 409 }
      )
    );
    vi.stubGlobal('fetch', fetchMock);
    const followUp = { broadcastId: 'b1', name: 'Update', message: 'Hello' };
    render(
      <LiveFollowUp
        result={{
          title: '',
          notes: [],
          followUp,
          groups: [
            {
              items: PEOPLE.slice(0, 1).map((item) => ({
                ...item,
                tick: true,
              })),
            },
          ],
        }}
        followUp={followUp}
        onSent={onSent}
        onClose={() => {}}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Asha’s chat' }));
    expect(
      await screen.findByText('WhatsApp is limiting messages to them.')
    ).toBeTruthy();
    expect(tab.location.href).toBe('');
    expect(tab.close).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /^Sent/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /chat/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(
      screen.getByText('Nothing was marked as sent, 1 skipped.')
    ).toBeTruthy();
    expect(fetchMock.mock.calls.map(([, init]) => init.method)).toEqual([
      'POST',
    ]);
    expect(onSent).not.toHaveBeenCalled();
  });

  it('[CPL-038] attaches the card to the bar and says the next words carry on from it', async () => {
    respondWith([
      {
        type: 'result',
        result: {
          title: 'Invoice draft for Ravi',
          groups: [],
          notes: [],
          invoice: { contactId: 'c1', percent: 1 },
        },
      },
      { type: 'done' },
    ]);
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    expect(screen.getByText('Type a task')).toBeTruthy();
    typeTask('Raise an invoice for Ravi');
    const card = await screen.findByRole('dialog', { name: 'Helper result' });
    const bar = document.querySelector('[data-tour="copilot-live-bar"]');
    expect(bar?.contains(card)).toBe(true);
    expect(bar?.firstElementChild).toBe(card);
    expect(
      bar?.contains(screen.getByRole('button', { name: 'End Helper Live' }))
    ).toBe(true);
    expect(
      screen.getByText('Ask for a change, like “add 18% GST”.')
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Close result' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(/Ask for a change/)).toBeNull();
    expect(screen.getByText('Type a task')).toBeTruthy();
  });

  it('[CPL-058] saves a drafted change from the card, and names the waiting draft when it is corrected', async () => {
    const card = (id: string, when: string) => ({
      type: 'result' as const,
      result: {
        title: 'Meeting with Anand Rao',
        summary: 'Check the details and confirm.',
        groups: [{ items: [{ label: 'When', subtitle: when }] }],
        notes: ['Nothing is saved until you confirm.'],
        command: {
          id,
          type: 'create_event',
          confirmLabel: 'Add to calendar',
          said: 'Schedule a meeting with Anand Rao on 4 January',
        },
      },
    });
    let turn = 0;
    const turns: LiveEvent[][] = [
      [card('a1', 'Mon 4 Jan, 10:00 am'), { type: 'done' }],
      [card('a2', 'Mon 4 Jan, 11:00 am'), { type: 'done' }],
      [
        {
          type: 'result',
          result: { title: '3 buyers', groups: [], notes: [] },
        },
        { type: 'done' },
      ],
    ];
    let saved: (() => void) | null = null;
    const fetchMock = vi.fn(async (...[input]: [unknown, RequestInit?]) => {
      if (String(input).endsWith('/api/copilot/actions')) {
        await new Promise<void>((resolve) => {
          saved = resolve;
        });
        return {
          ok: true,
          json: async () => ({
            data: { navigateTo: '/calendar?event=e1', undoable: false },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        body: null,
        text: async () => turns[turn++].map(encodeLiveEvent).join(''),
      };
    });
    vi.stubGlobal('fetch', fetchMock);
    const heard = vi.fn();
    window.addEventListener('copilot:command-saved', heard);
    const sent = (path: string) =>
      fetchMock.mock.calls
        .filter(([url]) => String(url).endsWith(path))
        .map(([, init]) => JSON.parse(String(init?.body)));

    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('Schedule a meeting with Anand Rao on 4 January');
    await screen.findByRole('button', { name: 'Add to calendar' });
    expect(handAnswer).not.toHaveBeenCalled();
    expect(screen.getByText(/Say a change, like “make it 11 am”/)).toBeTruthy();
    expect(sent('/api/copilot/live')[0].draft).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: /^Type a task/ }));
    typeTask('Make it 11 am');
    await screen.findByText(/11:00 am/);
    const asked = sent('/api/copilot/live')[1];
    expect(asked.draft).toBe('a1');
    expect(asked.history.at(-1).text).toBe(
      'Meeting with Anand Rao\n• When — Mon 4 Jan, 10:00 am\nAsked: Schedule a meeting with Anand Rao on 4 January\nNothing is saved until you confirm.'
    );
    expect(sent('/api/copilot/actions')).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Add to calendar' }));
    await waitFor(() => expect(saved).not.toBeNull());
    expect(sent('/api/copilot/actions')).toEqual([
      {
        actionId: 'a2',
        type: 'create_event',
        platform: 'web',
        decision: 'confirm',
      },
    ]);
    fireEvent.click(screen.getByRole('button', { name: /^Type a task/ }));
    typeTask('Show my buyers');
    await screen.findByText('3 buyers');
    saved!();
    await waitFor(() => expect(heard).toHaveBeenCalledTimes(1));
    expect(screen.getByText('3 buyers')).toBeTruthy();
    expect(sent('/api/copilot/live')[2].draft).toBe('a2');

    fireEvent.click(screen.getByLabelText('Earlier result'));
    await screen.findByText('Saved.');
    expect(
      screen.queryByRole('button', { name: 'Add to calendar' })
    ).toBeNull();
    expect(screen.getByText('Open it')).toBeTruthy();
    window.removeEventListener('copilot:command-saved', heard);
  });

  it('[CPL-059] saves a drafted note from the card, and keeps it when saving fails', async () => {
    const note = {
      id: '22222222-2222-4222-8222-222222222222',
      contactId: '11111111-1111-4111-8111-111111111111',
      text: 'Wants possession by March.',
    };
    const replies = [
      {
        ok: false,
        json: async () => ({ error: 'That contact is no longer here.' }),
      },
      {
        ok: true,
        json: async () => ({
          data: { navigateTo: `/contacts?contactId=${note.contactId}` },
        }),
      },
    ];
    const fetchMock = vi.fn(async (...[input]: [unknown, RequestInit?]) => {
      if (String(input).endsWith('/api/copilot/live/note')) {
        return replies.shift()!;
      }
      return {
        ok: true,
        status: 200,
        body: null,
        text: async () =>
          (
            [
              {
                type: 'result',
                result: {
                  title: 'Note for Anand Rao',
                  text: note.text,
                  groups: [],
                  notes: ['Not saved yet. Tap Save note to keep it.'],
                  note,
                },
              },
              { type: 'done' },
            ] as LiveEvent[]
          )
            .map(encodeLiveEvent)
            .join(''),
      };
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient();
    const refreshed = vi.spyOn(client, 'invalidateQueries');

    renderLive(client);
    await screen.findByLabelText('Task for the Helper');
    typeTask('Note that Anand Rao wants possession by March');
    const save = await screen.findByRole('button', { name: 'Save note' });
    expect(
      screen.getByText('Say a change to the note, or save it.')
    ).toBeTruthy();
    expect(handAnswer).not.toHaveBeenCalled();

    fireEvent.click(save);
    await screen.findByText('That contact is no longer here.');
    expect(screen.getByRole('button', { name: 'Save note' })).toBeTruthy();
    expect(refreshed).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    await screen.findByText('Saved on the contact.');
    expect(screen.queryByRole('button', { name: 'Save note' })).toBeNull();
    expect(screen.getByText('Open the contact')).toBeTruthy();
    expect(screen.getByText('Wants possession by March.')).toBeTruthy();
    const sent = fetchMock.mock.calls
      .filter(([url]) => String(url).endsWith('/api/copilot/live/note'))
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(sent).toEqual([{ note }, { note }]);
    expect(refreshed).toHaveBeenCalledWith({
      queryKey: ['contact', note.contactId, 'notes'],
    });
  });

  it('[CPL-061] dials a contact from a result row and asks how the call went', async () => {
    const events: LiveEvent[] = [
      {
        type: 'result',
        result: {
          title: '1 buyer and 1 listing',
          groups: [
            {
              items: [
                {
                  label: 'Anand Rao',
                  subtitle: 'Buyer',
                  navigateTo: '/contacts?contactId=c1',
                  ref: { entity: 'contacts', id: 'c1' },
                },
                {
                  label: 'Corner site',
                  navigateTo: '/inventory?propertyId=p1',
                  ref: { entity: 'properties', id: 'p1' },
                },
              ],
            },
          ],
          notes: [],
        },
      },
      { type: 'done' },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        body: null,
        text: async () => events.map(encodeLiveEvent).join(''),
      }))
    );
    const dialled = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => undefined);
    contactRead
      .mockReset()
      .mockResolvedValueOnce({
        data: { id: 'c1', name: 'Anand Rao', phone: ' ' },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { id: 'c1', name: 'Anand Rao', phone: '+919845012345' },
        error: null,
      });

    renderLive();
    await screen.findByLabelText('Task for the Helper');
    push.mockClear();
    typeTask('Who should I call today');
    const call = await screen.findByRole('button', { name: 'Call Anand Rao' });
    expect(
      screen.queryByRole('button', { name: 'Call Corner site' })
    ).toBeNull();

    fireEvent.click(call);
    await screen.findByText('No phone number is saved for this contact.');
    expect(dialled).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Call Anand Rao' }));
    await screen.findByText('Log this call? Anand Rao +919845012345');
    expect(dialled).toHaveBeenCalledWith('tel:+919845012345');
    expect(push).not.toHaveBeenCalled();
    dialled.mockRestore();
  });

  it('[CPL-048] warns before a client list is shared and keeps the card while the next task runs', async () => {
    const share = vi.fn(async () => {});
    Object.defineProperty(window.navigator, 'share', {
      value: share,
      configurable: true,
    });
    respondWith([
      {
        type: 'result',
        result: {
          title: 'Two buyers',
          groups: [{ items: PEOPLE.slice(0, 2) }],
          notes: [],
        },
      },
      { type: 'done' },
    ]);
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('Buyers');
    await screen.findByText('Two buyers');
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(screen.getByText(/This list has 2 client records/)).toBeTruthy();
    expect(share).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Do not share' }));
    expect(screen.queryByText(/This list has 2 client records/)).toBeNull();

    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {}))
    );
    fireEvent.click(screen.getByRole('button', { name: /^Type a task/ }));
    typeTask('Which of them called');
    expect(screen.getByText('Two buyers')).toBeTruthy();
    Reflect.deleteProperty(navigator, 'share');
  });

  it('[CPL-031] shows a written answer in the card and stays open', async () => {
    respondWith([
      {
        type: 'result',
        result: {
          title: 'Here is the answer',
          text: 'Open Inventory and press Add property.',
          groups: [],
          notes: [],
        },
      },
      { type: 'done' },
    ]);
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('How do I add a property?');
    expect(
      await screen.findByText('Open Inventory and press Add property.')
    ).toBeTruthy();
    expect(handAnswer).not.toHaveBeenCalled();
    expect(stopLive).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('button', { name: 'Review and send' })
    ).toBeNull();
  });

  it('[CPL-020] opens the screen the Helper asks for and shows the result with tappable records', async () => {
    const fetchMock = respondWith([
      { type: 'task', title: 'Find Meridian Park buyers' },
      {
        type: 'navigate',
        navigateTo: '/contacts?search=Meridian',
        label: 'Contacts',
      },
      {
        type: 'result',
        result: {
          title: '2 contacts match Meridian Park',
          summary: 'Two contacts mention it.',
          groups: [
            {
              heading: 'Contacts',
              items: [
                {
                  label: 'Asha',
                  subtitle: 'Buyer',
                  navigateTo: '/contacts?contactId=c1',
                },
                { label: 'Bala', navigateTo: '/contacts?contactId=c2' },
              ],
              total: 9,
            },
          ],
          notes: ['Some matches are only a tag.'],
        },
      },
      { type: 'done' },
    ]);
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('List the buyers of Meridian Park');

    expect(
      await screen.findByText(
        '2 contacts match Meridian Park',
        {},
        { timeout: 4000 }
      )
    ).toBeTruthy();
    expect(push).toHaveBeenCalledWith('/contacts?search=Meridian');
    expect(screen.getByText('Showing 2 of 9.')).toBeTruthy();
    expect(screen.getByText('Some matches are only a tag.')).toBeTruthy();
    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { body: string },
    ];
    const sent = JSON.parse(init.body);
    expect(sent).toMatchObject({
      message: 'List the buyers of Meridian Park',
      pathname: '/pipelines',
      platform: 'web',
      viaVoice: false,
    });

    fireEvent.click(screen.getByText('Asha'));
    expect(push).toHaveBeenLastCalledWith('/contacts?contactId=c1');
    expect(screen.queryByText('2 contacts match Meridian Park')).toBeNull();

    fireEvent.click(
      screen.getByRole('button', { name: 'Show earlier results' })
    );
    expect(screen.getByText('2 contacts match Meridian Park')).toBeTruthy();
    expect(
      screen.getByText('You asked: List the buyers of Meridian Park')
    ).toBeTruthy();
  });

  it('[CPL-051] always shows the history button, and says when there is nothing yet', async () => {
    renderLive();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Show earlier results' })
    );
    expect(screen.getByText('No results yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close history' }));
    expect(screen.queryByText('No results yet')).toBeNull();
  });

  it('[CPL-051] closes the empty history on Escape without ending Live', async () => {
    renderLive();
    const history = await screen.findByRole('button', {
      name: 'Show earlier results',
    });
    fireEvent.click(history);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText('No results yet')).toBeNull();
    expect(stopLive).not.toHaveBeenCalled();
  });

  it('[CPL-051] offers another try when the saved results did not load', async () => {
    saved.state = 'failed';
    try {
      renderLive();
      fireEvent.click(
        await screen.findByRole('button', { name: 'Show earlier results' })
      );
      expect(screen.queryByText('No results yet')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(reloadLiveResults).toHaveBeenCalledTimes(1);
    } finally {
      saved.state = 'ready';
    }
  });

  it('[CPL-051] clears the history only after the member confirms', async () => {
    respondWith([
      { type: 'result', result: { title: 'Kept', groups: [], notes: [] } },
      { type: 'done' },
    ]);
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    vi.stubGlobal('confirm', confirm);
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('A task');
    await screen.findByText('Kept', {}, { timeout: 4000 });
    const clear = screen.getByRole('button', { name: 'Clear history' });
    fireEvent.click(clear);
    expect(screen.getByText('Kept')).toBeTruthy();
    fireEvent.click(clear);
    await waitFor(() => expect(screen.queryByText('Kept')).toBeNull());
  });

  it('[CPL-024] keeps an earlier result reachable after a later task', async () => {
    const result = (title: string) => ({
      type: 'result' as const,
      result: { title, groups: [], notes: [] },
    });
    respondWith([result('First answer'), { type: 'done' }]);
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('First task');
    await screen.findByText('First answer', {}, { timeout: 4000 });

    respondWith([result('Second answer'), { type: 'done' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Type instead' }));
    typeTask('Second task');
    await screen.findByText('Second answer', {}, { timeout: 4000 });
    expect(screen.getByText('1 of 2')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Earlier result' }));
    expect(screen.getByText('First answer')).toBeTruthy();
    expect(screen.getByText('You asked: First task')).toBeTruthy();
  });

  it('[CPL-021] hands an instruction to the Helper panel for confirmation', async () => {
    const answer = { reply: 'Confirm this site visit.' };
    respondWith([{ type: 'answer', answer }, { type: 'done' }]);
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('Schedule a site visit with Ramesh tomorrow 5 pm');

    await waitFor(() =>
      expect(handAnswer).toHaveBeenCalledWith({
        message: 'Schedule a site visit with Ramesh tomorrow 5 pm',
        answer,
      })
    );
  });

  it('[CPL-022] ends Live from the bar', async () => {
    renderLive();
    fireEvent.click(
      await screen.findByRole('button', { name: 'End Helper Live' })
    );
    expect(stopLive).toHaveBeenCalled();
  });

  it('[CPL-039] opens the Helper panel from the bar, and hides the way there while a task runs', async () => {
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    fireEvent.click(screen.getByRole('button', { name: 'Guides and chat' }));

    expect(stopLive).toHaveBeenCalledOnce();
    expect(openPanel).toHaveBeenCalledOnce();

    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {}))
    );
    typeTask('Deals above 2 crore');
    await screen.findByText('Stop');
    expect(
      screen.queryByRole('button', { name: 'Guides and chat' })
    ).toBeNull();
  });

  describe('microphone', () => {
    let level = 128;
    let opened = 0;
    let live = 0;

    beforeEach(() => {
      level = 128;
      opened = 0;
      live = 0;
      vi.stubGlobal(
        'MediaRecorder',
        class {
          static isTypeSupported = () => true;
          state = 'inactive';
          mimeType = 'audio/webm';
          ondataavailable: ((event: { data: Blob }) => void) | null = null;
          onstop: (() => void) | null = null;
          start() {
            this.state = 'recording';
          }
          stop() {
            this.state = 'inactive';
            this.ondataavailable?.({ data: new Blob(['x'.repeat(2000)]) });
            this.onstop?.();
          }
        }
      );
      vi.stubGlobal(
        'AudioContext',
        class {
          createAnalyser = () => ({
            fftSize: 1024,
            getByteTimeDomainData: (samples: Uint8Array) => samples.fill(level),
          });
          createMediaStreamSource = () => ({ connect: () => {} });
          close = async () => {};
        }
      );
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: async () => {
            opened += 1;
            live += 1;
            return { getTracks: () => [{ stop: () => (live -= 1) }] };
          },
        },
      });
    });
    afterEach(() => {
      vi.useRealTimers();
      Reflect.deleteProperty(navigator, 'mediaDevices');
    });

    it('[CPL-025] does not listen again after a result until the mic is tapped', async () => {
      respondWith([
        { type: 'result', result: { title: 'Done', groups: [], notes: [] } },
        { type: 'done' },
      ]);
      renderLive();
      await screen.findByText('Listening');
      expect(live).toBe(1);

      fireEvent.click(screen.getByRole('button', { name: 'Type instead' }));
      expect(live).toBe(0);
      typeTask('List my buyers');
      await screen.findByText('Done', {}, { timeout: 4000 });
      await screen.findByText('Tap the mic to continue');
      expect(opened).toBe(1);
      expect(live).toBe(0);

      fireEvent.click(screen.getByRole('button', { name: 'Speak a task' }));
      await screen.findByText('Listening');
      expect(screen.getByText('Done')).toBeTruthy();
      expect(live).toBe(1);
    });

    it('[CPL-025] releases the microphone when nobody speaks, sending nothing', async () => {
      const fetchMock = respondWith([]);
      vi.useFakeTimers();
      renderLive();
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(screen.getByText('Listening')).toBeTruthy();
      await act(() => vi.advanceTimersByTimeAsync(9000));
      expect(screen.getByText('Tap the mic to speak')).toBeTruthy();
      expect(live).toBe(0);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
      [true, 2],
      [false, 1],
    ])(
      '[CPL-025] runs clear speech only when it was said to the Helper (%s)',
      async (direct, calls) => {
        const fetchMock = vi.fn(async (url: string) =>
          url.includes('transcribe')
            ? Response.json({
                data: { transcript: 'List my buyers', autoSend: true, direct },
              })
            : new Response('{"type":"done"}\n')
        );
        vi.stubGlobal('fetch', fetchMock);
        renderLive();
        await screen.findByText('Listening');
        level = 200;
        await screen.findByText('Hearing you');
        fireEvent.click(
          screen.getByRole('button', { name: 'Finish speaking' })
        );
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(calls));
        if (!direct) {
          await waitFor(() =>
            expect(
              (
                screen.getByLabelText(
                  'Task for the Helper'
                ) as HTMLTextAreaElement
              ).value
            ).toBe('List my buyers')
          );
          expect(fetchMock).toHaveBeenCalledTimes(1);
        }
      }
    );

    it('[CPL-038] opens a wave that follows the voice, and closes and opens it on a tap', async () => {
      respondWith([]);
      const { container } = renderLive();
      const words = await screen.findByRole('button', { name: /^Listening/ });
      const heights = () =>
        Array.from(
          container.querySelectorAll<HTMLElement>(
            '[data-slot="live-voice-wave"] span'
          )
        ).map((bar) => parseInt(bar.style.height, 10));
      expect(words.getAttribute('aria-expanded')).toBe('true');
      expect(
        container.querySelector('[data-slot="live-mic-pulse"]')
      ).not.toBeNull();
      expect(Math.max(...heights())).toBeLessThan(25);
      const open = heights().length;

      level = 200;
      await screen.findByText('Hearing you');
      await waitFor(() => expect(Math.max(...heights())).toBeGreaterThan(80));

      fireEvent.click(screen.getByRole('button', { name: 'Show less' }));
      expect(words.getAttribute('aria-expanded')).toBe('false');
      expect(heights().length).toBeGreaterThan(0);
      expect(heights().length).toBeLessThan(open);
      expect(live).toBe(1);
      fireEvent.click(words);
      expect(heights()).toHaveLength(open);
      expect(live).toBe(1);
    });

    it('[CPL-038] starts listening from the words beside the mic, but not over a text being written', async () => {
      respondWith([]);
      renderLive();
      await screen.findByText('Listening');
      fireEvent.click(screen.getByRole('button', { name: 'Stop listening' }));
      fireEvent.click(
        screen.getByRole('button', { name: 'Tap the mic to speak' })
      );
      await screen.findByText('Listening');
      expect(opened).toBe(2);

      fireEvent.click(screen.getByRole('button', { name: 'Type instead' }));
      fireEvent.change(screen.getByLabelText('Task for the Helper'), {
        target: { value: 'List my buyers' },
      });
      fireEvent.click(
        screen.getByRole('button', { name: 'Tap the mic to speak' })
      );
      expect(opened).toBe(2);
      expect(
        (screen.getByLabelText('Task for the Helper') as HTMLTextAreaElement)
          .value
      ).toBe('List my buyers');
    });

    it('[CPL-025] discards what it was hearing when an earlier result is opened', async () => {
      respondWith([
        { type: 'result', result: { title: 'Kept', groups: [], notes: [] } },
        { type: 'done' },
      ]);
      renderLive();
      await screen.findByText('Listening');
      fireEvent.click(screen.getByRole('button', { name: 'Type instead' }));
      typeTask('First');
      await screen.findByText('Kept', {}, { timeout: 4000 });
      fireEvent.click(screen.getByRole('button', { name: 'Close result' }));

      const fetchMock = respondWith([]);
      fireEvent.click(screen.getByRole('button', { name: 'Speak a task' }));
      await screen.findByText('Listening');
      level = 200;
      await screen.findByText('Hearing you');
      fireEvent.click(
        screen.getByRole('button', { name: 'Show earlier results' })
      );
      expect(screen.getByText('Kept')).toBeTruthy();
      expect(live).toBe(0);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it('[CPL-034] opens the Share screen for a share result without covering it with a card', async () => {
    const fetchMock = respondWith([
      {
        type: 'result',
        result: {
          title: 'Share BTM plot with Chetan kumar',
          summary: 'I opened Share for BTM plot with Chetan kumar picked.',
          groups: [{ heading: 'Listing', items: [{ label: 'BTM plot' }] }],
          notes: ['Nothing is sent until you press Send on the Share screen.'],
          share: {
            navigateTo:
              '/inventory?sharePropertyId=p1&shareContactIds=c1&copilotAction=live-1',
          },
        },
      },
      { type: 'done' },
    ]);
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('send BTM plot details to Chetan Kumar agent');
    await waitFor(
      () =>
        expect(push).toHaveBeenLastCalledWith(
          '/inventory?sharePropertyId=p1&shareContactIds=c1&copilotAction=live-1'
        ),
      { timeout: 4000 }
    );
    expect(screen.queryByText('Share BTM plot with Chetan kumar')).toBeNull();
    await waitFor(() =>
      expect(document.querySelector('.fixed.bottom-5.z-40')).not.toBeNull()
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('[CPL-054] opens Greetings and hands over the ask, so the card starts composing there', async () => {
    const navigateTo =
      '/broadcasts?tab=greetings&greeting=new_year&copilotAction=live-7';
    respondWith([
      {
        type: 'result',
        result: {
          title: 'New Year greeting card',
          summary: 'I opened Greetings.',
          groups: [],
          notes: [],
          share: { navigateTo, screen: 'Greetings', compose: true },
        },
      },
      { type: 'done' },
    ]);
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('Create a New Year card for my clients');
    await waitFor(() => expect(push).toHaveBeenLastCalledWith(navigateTo), {
      timeout: 4000,
    });
    expect(takeGreetingCompose('live-7')).toBe(true);
  });

  it('[CPL-037] Share sends the listings with their links, fetched when Share is pressed', async () => {
    const listing = '11111111-1111-4111-8111-111111111111';
    const live = [
      {
        type: 'result',
        result: {
          title: 'Commercial plots',
          groups: [
            {
              heading: 'Plots',
              items: [
                {
                  label: 'BTM plot',
                  subtitle: 'PROP-3011 · Available · ₹5.28 Cr',
                  ref: { entity: 'properties', id: listing },
                },
              ],
            },
          ],
          notes: ['Only the 100 most recent matches were checked.'],
        },
      },
      { type: 'done' },
    ] as LiveEvent[];
    const fetchMock = vi.fn(async (url: unknown) =>
      String(url).endsWith('/share-links')
        ? {
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                shareId: 'share-1',
                allUrl: null,
                links: {
                  [listing]:
                    'https://acme.convoreal.com/?property_id=PROP-3011&s=share-1',
                },
                listings: {
                  [listing]: {
                    title: 'Plot in BTM 4th Stage',
                    facts: 'PROP-3011 · Available · ₹5.28 Cr · BTM 4th Stage',
                  },
                },
              },
            }),
          }
        : {
            ok: true,
            status: 200,
            body: null,
            text: async () => live.map(encodeLiveEvent).join(''),
          }
    );
    vi.stubGlobal('fetch', fetchMock);
    const share = vi.fn(async () => {});
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: share,
    });
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('commercial plots');
    await screen.findByText('Commercial plots', {}, { timeout: 4000 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    shareWithoutAPerson();
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/copilot/live/share-links',
      expect.objectContaining({
        body: JSON.stringify({ title: 'Commercial plots', ids: [listing] }),
      })
    );
    expect(share).toHaveBeenCalledWith({
      text: [
        '🏡 *A listing for you*',
        '',
        '1. *Plot in BTM 4th Stage*',
        'PROP-3011 · Available · ₹5.28 Cr · BTM 4th Stage',
        'https://acme.convoreal.com/?property_id=PROP-3011&s=share-1',
      ].join('\n'),
    });
    Reflect.deleteProperty(navigator, 'share');
  });

  it('[CPL-037] shares nothing when the listing links cannot be added', async () => {
    const listing = '11111111-1111-4111-8111-111111111111';
    const live = [
      {
        type: 'result',
        result: {
          title: 'Commercial plots',
          groups: [
            {
              items: [
                {
                  label: 'BTM plot',
                  ref: { entity: 'properties', id: listing },
                },
              ],
            },
          ],
          notes: [],
        },
      },
      { type: 'done' },
    ] as LiveEvent[];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) =>
        String(url).endsWith('/share-links')
          ? { ok: false, status: 500, json: async () => ({}) }
          : {
              ok: true,
              status: 200,
              body: null,
              text: async () => live.map(encodeLiveEvent).join(''),
            }
      )
    );
    const share = vi.fn(async () => {});
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: share,
    });
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('commercial plots');
    await screen.findByText('Commercial plots', {}, { timeout: 4000 });
    shareWithoutAPerson();
    await screen.findByText(
      'Could not add the listing links, so nothing was shared. Try again.'
    );
    expect(share).not.toHaveBeenCalled();
    Reflect.deleteProperty(navigator, 'share');
  });

  it('[CPL-037] shares nothing and says why when no listing has a public page', async () => {
    const live = [
      {
        type: 'result',
        result: {
          title: 'Draft plots',
          groups: [
            {
              items: [
                {
                  label: 'Unpublished plot',
                  subtitle: 'PROP-9 · Available · ₹3 Cr',
                  ref: {
                    entity: 'properties',
                    id: '11111111-1111-4111-8111-111111111111',
                  },
                },
              ],
            },
          ],
          notes: [],
        },
      },
      { type: 'done' },
    ] as LiveEvent[];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) =>
        String(url).endsWith('/share-links')
          ? {
              ok: true,
              status: 200,
              json: async () => ({
                data: { shareId: null, allUrl: null, links: {}, listings: {} },
              }),
            }
          : {
              ok: true,
              status: 200,
              body: null,
              text: async () => live.map(encodeLiveEvent).join(''),
            }
      )
    );
    const share = vi.fn(async () => {});
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: share,
    });
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('draft plots');
    await screen.findByText('Draft plots', {}, { timeout: 4000 });
    shareWithoutAPerson();
    await screen.findByText(/None of these listings is on your showcase/);
    expect(share).not.toHaveBeenCalled();
    Reflect.deleteProperty(navigator, 'share');
  });

  describe('[CPL-040] Share asks who the list is for', () => {
    const listing = '11111111-1111-4111-8111-111111111111';
    const divya = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const result = [
      {
        type: 'result',
        result: {
          title: 'Commercial plots',
          groups: [
            {
              items: [
                {
                  label: 'BTM plot',
                  ref: { entity: 'properties', id: listing },
                },
              ],
            },
          ],
          notes: [],
        },
      },
      { type: 'done' },
    ] as LiveEvent[];
    const linked = {
      shareId: 'share-1',
      allUrl: null,
      links: {
        [listing]: `https://acme.convoreal.com/?property_id=PROP-3011&s=share-1&v=${divya}`,
      },
      listings: { [listing]: { title: 'Plot in BTM', facts: 'PROP-3011' } },
      recipient: { id: divya, name: 'Divya', phone: '919000000001' },
      withheld: 0,
    };

    function serve(share: { status: number; data?: unknown }, recorded = true) {
      const fetchMock = vi.fn<
        (input: unknown, init?: RequestInit) => Promise<unknown>
      >(async (input) => {
        const url = String(input);
        const answer = (status: number, body: unknown) => ({
          ok: status < 400,
          status,
          json: async () => body,
        });
        if (url.endsWith('/share-links'))
          return answer(share.status, { data: share.data });
        if (url.endsWith('/share-listings'))
          return answer(recorded ? 200 : 500, {});
        if (url.startsWith('/api/copilot/entities'))
          return answer(200, {
            data: [
              {
                kind: 'contact',
                id: divya,
                symbol: '@',
                label: 'Divya Herle',
                subtitle: 'Others',
                href: '/contacts',
              },
            ],
          });
        return {
          ok: true,
          status: 200,
          body: null,
          text: async () => result.map(encodeLiveEvent).join(''),
        };
      });
      vi.stubGlobal('fetch', fetchMock);
      return fetchMock;
    }

    function chatTab() {
      const tab = { opener: {}, location: { href: '' }, close: vi.fn() };
      const open = vi
        .spyOn(window, 'open')
        .mockReturnValue(tab as unknown as Window);
      return { tab, open };
    }

    async function pickDivya() {
      renderLive();
      await screen.findByLabelText('Task for the Helper');
      typeTask('commercial plots');
      await screen.findByText('Commercial plots', {}, { timeout: 4000 });
      fireEvent.click(screen.getByRole('button', { name: 'Share' }));
      expect(screen.getByText('Who is this for?')).toBeTruthy();
      fireEvent.click(await screen.findByText('Divya Herle'));
    }

    afterEach(() => vi.restoreAllMocks());

    it('[CPL-040] opens the chosen person’s own chat with their link and records the share', async () => {
      const fetchMock = serve({ status: 200, data: linked });
      const { tab, open } = chatTab();
      await pickDivya();
      expect(open).toHaveBeenCalledWith('', '_blank');
      await waitFor(() => expect(tab.location.href).not.toBe(''));
      const chat = new URL(tab.location.href);
      expect(chat.origin + chat.pathname).toBe('https://wa.me/919000000001');
      expect(chat.searchParams.get('text')).toBe(
        [
          'Hi Divya!',
          '',
          '🏡 *A listing for you*',
          '',
          '1. *Plot in BTM*',
          'PROP-3011',
          linked.links[listing],
        ].join('\n')
      );
      expect(tab.opener).toBeNull();
      expect(tab.close).not.toHaveBeenCalled();
      const bodyOf = (path: string) =>
        JSON.parse(
          String(
            fetchMock.mock.calls.find(([url]) =>
              String(url).endsWith(path)
            )![1]!.body
          )
        );
      expect(bodyOf('/share-links')).toEqual({
        title: 'Commercial plots',
        ids: [listing],
        contactId: divya,
      });
      await waitFor(() =>
        expect(bodyOf(`/api/contacts/${divya}/share-listings`)).toEqual({
          property_ids: [listing],
        })
      );
      expect(screen.queryByText('Who is this for?')).toBeNull();
      await screen.findByText(/Ready for Divya/);
    });

    it('[CPL-040] goes back to the result, not past it, on Escape', async () => {
      const fetchMock = serve({ status: 200, data: linked });
      renderLive();
      await screen.findByLabelText('Task for the Helper');
      typeTask('commercial plots');
      await screen.findByText('Commercial plots', {}, { timeout: 4000 });
      fireEvent.click(screen.getByRole('button', { name: 'Share' }));
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(screen.queryByText('Who is this for?')).toBeNull();
      expect(screen.getByText('Commercial plots')).toBeTruthy();
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).endsWith('/share-links')
        )
      ).toBe(false);
    });

    it('[CPL-040] sends nothing to a person marked Do not contact', async () => {
      const fetchMock = serve({ status: 409 });
      const { tab } = chatTab();
      await pickDivya();
      await screen.findByText(/marked Do not contact/);
      expect(tab.close).toHaveBeenCalled();
      expect(tab.location.href).toBe('');
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).endsWith('/share-listings')
        )
      ).toBe(false);
    });

    it('[CPL-040] never sends an answer that does not name the person as theirs', async () => {
      serve({ status: 200, data: { ...linked, recipient: null } });
      const { tab } = chatTab();
      await pickDivya();
      await screen.findByText(/Could not add the listing links/);
      expect(tab.location.href).toBe('');
      expect(tab.close).toHaveBeenCalled();
    });

    it('[CPL-040] copies the message when the browser blocks the chat, and says when it could not be recorded', async () => {
      serve({ status: 200, data: linked }, false);
      vi.spyOn(window, 'open').mockReturnValue(null);
      const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      });
      await pickDivya();
      await screen.findByText(/could not be added to this contact/);
      expect(writeText.mock.calls[0][0]).toContain('Hi Divya!');
      Reflect.deleteProperty(navigator, 'clipboard');
    });
  });

  it('[CPL-037] says the copy failed, not the links, when the browser can neither share nor copy', async () => {
    respondWith([
      {
        type: 'result',
        result: {
          title: 'Buyers',
          groups: [{ items: [{ label: 'Asha' }] }],
          notes: [],
        },
      },
      { type: 'done' },
    ]);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('buyers');
    await screen.findByText('Buyers', {}, { timeout: 4000 });
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await screen.findByText('Could not copy. Select the text instead.');
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  it('[CPL-038] wraps a long text, grows when touched, and sends on Enter but not on Shift and Enter', async () => {
    const fetchMock = respondWith([{ type: 'done' }]);
    renderLive();
    const box = await screen.findByLabelText('Task for the Helper');
    expect(box.tagName).toBe('TEXTAREA');
    fireEvent.focus(box);
    expect(box.className).toContain('max-h-56');
    fireEvent.click(screen.getByRole('button', { name: 'Type a task' }));
    expect(box.className).toContain('max-h-20');
    fireEvent.focus(box);
    expect(box.className).toContain('max-h-56');
    fireEvent.change(box, { target: { value: 'List my buyers' } });
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('[CPL-026] opens the rest of a capped list', async () => {
    respondWith([
      {
        type: 'result',
        result: {
          title: 'Buyers',
          groups: [
            {
              items: [{ label: 'Asha' }],
              total: 14,
              seeAll: {
                navigateTo: '/contacts?search=Meridian',
                label: 'See all in Contacts',
              },
            },
          ],
          notes: [],
        },
      },
      { type: 'done' },
    ]);
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('buyers');
    fireEvent.click(
      await screen.findByText('See all in Contacts', {}, { timeout: 4000 })
    );
    expect(push).toHaveBeenLastCalledWith('/contacts?search=Meridian');
    expect(screen.queryByText('Buyers')).toBeNull();
  });

  it('[CPL-027] sends the list on screen with a follow-up, and a result to the chat', async () => {
    const fetchMock = respondWith([
      {
        type: 'result',
        result: {
          title: 'Buyers',
          groups: [
            {
              items: [{ label: 'Asha', ref: { entity: 'contacts', id: 'c1' } }],
            },
          ],
          notes: [],
        },
      },
      { type: 'done' },
    ]);
    renderLive();
    await screen.findByLabelText('Task for the Helper');
    typeTask('buyers');
    await screen.findByText('Buyers', {}, { timeout: 4000 });
    fireEvent.click(screen.getByRole('button', { name: 'Type instead' }));
    typeTask('message the first one');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const bodies = (
      fetchMock.mock.calls as unknown as Array<[string, { body: string }]>
    ).map(([, init]) => JSON.parse(init.body));
    expect(bodies[0].screen).toBeUndefined();
    expect(bodies[1].screen).toEqual([{ entity: 'contacts', ids: ['c1'] }]);

    await screen.findByText('Buyers', {}, { timeout: 4000 });
    fireEvent.click(
      screen.getByRole('button', { name: 'Send to Helper chat' })
    );
    expect(handAnswer).toHaveBeenCalledWith({
      message: 'message the first one',
      answer: { reply: 'Buyers\n• Asha' },
    });
  });
});
