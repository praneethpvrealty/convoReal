// @vitest-environment happy-dom

import {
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
});
