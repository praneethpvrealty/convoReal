// @vitest-environment happy-dom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CopilotLive } from './copilot-live';
import { encodeLiveEvent, type LiveEvent } from '@/lib/copilot/live/protocol';

const push = vi.fn();
const stopLive = vi.fn();
const handAnswer = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/pipelines',
}));

vi.mock('./copilot-context', async () => {
  const React = await import('react');
  const { rememberLiveResult } = await import('@/lib/copilot/live/results');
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
      return { stopLive, handAnswer, liveResults, addLiveResult };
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

function typeTask(text: string) {
  const input = screen.getByLabelText('Task for the Helper');
  fireEvent.change(input, { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send task' }));
}

describe('CopilotLive', () => {
  beforeEach(() => {
    push.mockClear();
    stopLive.mockClear();
    handAnswer.mockClear();
    window.localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('[CPL-022] falls back to typing when the browser has no microphone support', async () => {
    render(<CopilotLive />);
    expect(await screen.findByLabelText('Task for the Helper')).toBeTruthy();
    expect(screen.getByText(/Voice is not supported/)).toBeTruthy();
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
    render(<CopilotLive />);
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

  it('[CPL-024] keeps an earlier result reachable after a later task', async () => {
    const result = (title: string) => ({
      type: 'result' as const,
      result: { title, groups: [], notes: [] },
    });
    respondWith([result('First answer'), { type: 'done' }]);
    render(<CopilotLive />);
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
    render(<CopilotLive />);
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
    render(<CopilotLive />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'End Helper Live' })
    );
    expect(stopLive).toHaveBeenCalled();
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
      render(<CopilotLive />);
      await screen.findByText('Listening');
      expect(live).toBe(1);

      fireEvent.click(screen.getByRole('button', { name: 'Type instead' }));
      expect(live).toBe(0);
      typeTask('List my buyers');
      await screen.findByText('Done', {}, { timeout: 4000 });
      await screen.findByText('Tap the mic to speak');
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
      render(<CopilotLive />);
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
        render(<CopilotLive />);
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
              (screen.getByLabelText('Task for the Helper') as HTMLInputElement)
                .value
            ).toBe('List my buyers')
          );
          expect(fetchMock).toHaveBeenCalledTimes(1);
        }
      }
    );

    it('[CPL-025] discards what it was hearing when an earlier result is opened', async () => {
      respondWith([
        { type: 'result', result: { title: 'Kept', groups: [], notes: [] } },
        { type: 'done' },
      ]);
      render(<CopilotLive />);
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
    render(<CopilotLive />);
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
    render(<CopilotLive />);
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
