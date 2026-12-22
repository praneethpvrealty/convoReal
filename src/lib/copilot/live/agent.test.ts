import { describe, expect, it, vi } from 'vitest';
import {
  buildLivePagePath,
  buildLiveResult,
  LIVE_PARTIAL_NOTE,
  isLiveDelegated,
  runLiveTurn,
  type LiveAgentInput,
} from './agent';
import { liveEntity } from './catalog';
import type { LiveEvent } from './protocol';
import type { LiveRecordResult } from './records';

const contacts = liveEntity('contacts')!;

function found(names: string[], total = names.length): LiveRecordResult {
  return {
    entity: contacts,
    records: names.map((name, index) => ({
      id: `c${index + 1}`,
      title: name,
      subtitle: 'Buyer',
      navigateTo: `/contacts?contactId=c${index + 1}`,
      matched: ['tag'],
    })),
    total,
    ignored: [],
    partial: false,
  };
}

function setup(replies: string[], overrides: Partial<LiveAgentInput> = {}) {
  const events: LiveEvent[] = [];
  const model = vi.fn(async () => replies.shift() ?? '{"helper": true}');
  const input: LiveAgentInput = {
    message: 'List the buyers of Meridian Park',
    pathname: '/dashboard',
    history: [],
    entities: [],
    languageName: 'English',
    emit: (event) => events.push(event),
    model,
    records: vi.fn(async () => found(['Asha', 'Bala', 'Charu'])),
    interest: vi.fn(async () => ({
      properties: [
        { id: 'p1', title: 'Meridian Park', code: 'PROP-1', ownerName: null },
      ],
      contacts: [],
      matches: [],
      total: 0,
    })),
    chats: vi.fn(async () => new Map<string, string>()),
    helper: vi.fn(async () => ({ reply: 'from the helper' })),
    ...overrides,
  };
  return { events, input, model };
}

describe('Helper Live agent', () => {
  it('[CPL-020] reads records, drives the screen and shows only rows a tool returned', async () => {
    const { events, input } = setup([
      JSON.stringify({
        task: 'Find Meridian Park buyers',
        calls: [
          { tool: 'who_engaged', args: { listing: 'Meridian Park' } },
          {
            tool: 'find_records',
            args: { entity: 'contacts', text: 'Meridian Park' },
          },
        ],
      }),
      JSON.stringify({
        task: 'Find Meridian Park buyers',
        final: {
          title: '2 contacts match Meridian Park',
          summary: 'Two contacts mention it.',
          groups: [
            { heading: 'Contacts', from: 'r2', pick: [1, 3, 99] },
            { heading: 'Made up', from: 'r9' },
          ],
          notes: ['Some matches are only a tag.'],
          open: {
            page: '/contacts',
            params: { search: 'Meridian Park', evil: 'x' },
          },
        },
      }),
    ]);
    await runLiveTurn(input);

    expect(events[0]).toEqual({
      type: 'task',
      title: 'Find Meridian Park buyers',
    });
    expect(events).toContainEqual({
      type: 'navigate',
      navigateTo: '/contacts?search=Meridian+Park',
      label: 'Contacts',
    });
    expect(events.filter((event) => event.type === 'navigate')).toHaveLength(1);
    const result = events.find((event) => event.type === 'result');
    expect(result).toEqual({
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
                ref: { entity: 'contacts', id: 'c1' },
              },
              {
                label: 'Charu',
                subtitle: 'Buyer',
                navigateTo: '/contacts?contactId=c3',
                ref: { entity: 'contacts', id: 'c3' },
              },
            ],
            source: 'find_records contacts text="Meridian Park"',
          },
        ],
        notes: ['Some matches are only a tag.'],
      },
    });
    expect(events.at(-1)).toEqual({ type: 'done' });
    expect(input.interest).toHaveBeenCalledWith(
      expect.objectContaining({
        direction: 'contacts',
        propertyProbe: 'Meridian Park',
        full: true,
        loose: true,
      })
    );
    expect(input.helper).not.toHaveBeenCalled();
  });

  it('[CPL-020] states the full count when more records matched than are listed', async () => {
    const { events, input } = setup(
      [
        '{"task":"Deals","calls":[{"tool":"find_records","args":{"entity":"contacts"}}]}',
        '{"final":{"title":"40 contacts","groups":[{"from":"r1"}],"notes":[]}}',
      ],
      { records: vi.fn(async () => found(['Asha', 'Bala'], 40)) }
    );
    await runLiveTurn(input);
    const result = events.find((event) => event.type === 'result');
    expect(result?.type === 'result' && result.result.groups[0].total).toBe(40);
  });

  it('[CPL-020] adds its own caveat when a list came from a capped set', async () => {
    const { events, input } = setup(
      [
        '{"task":"Hot leads","calls":[{"tool":"find_records","args":{"entity":"contacts","text":"whitefield","filters":{"temperature":"hot"}}}]}',
        '{"final":{"title":"2 hot leads","groups":[{"from":"r1"}],"notes":[]}}',
      ],
      {
        records: vi.fn(async () => ({
          ...found(['Asha', 'Bala']),
          partial: true,
        })),
      }
    );
    await runLiveTurn(input);
    const result = events.find((event) => event.type === 'result');
    expect(result?.type === 'result' && result.result.notes).toEqual([
      LIVE_PARTIAL_NOTE,
    ]);
  });

  it('[CPL-021] hands an instruction to the existing Helper without calling the model', async () => {
    const { events, input, model } = setup([], {
      message: 'Schedule a site visit with Ramesh tomorrow at 5 pm',
    });
    await runLiveTurn(input);
    expect(model).not.toHaveBeenCalled();
    expect(events).toEqual([
      { type: 'answer', answer: { reply: 'from the helper' } },
      { type: 'done' },
    ]);
  });

  it('[CPL-021] hands a how-to question and an unreadable model reply to the existing Helper', async () => {
    const howTo = setup(['{"helper": true}'], {
      message: 'How do I add a property?',
    });
    await runLiveTurn(howTo.input);
    expect(howTo.events[0]).toEqual({
      type: 'answer',
      answer: { reply: 'from the helper' },
    });

    const broken = setup(['not json at all'], {
      message: 'Who are my hot buyers?',
    });
    await runLiveTurn(broken.input);
    expect(broken.events[0].type).toBe('answer');
  });

  it('[CPL-020] opens a page in one step and refuses a page outside the catalogue', async () => {
    const { events, input } = setup(
      [
        '{"task":"Open broadcasts","final":{"title":"Broadcasts","groups":[],"notes":[],"open":{"page":"/broadcasts"}}}',
      ],
      { message: 'Open the broadcasts page' }
    );
    await runLiveTurn(input);
    expect(events).toContainEqual({
      type: 'navigate',
      navigateTo: '/broadcasts',
      label: 'Broadcasts',
    });
    expect(buildLivePagePath('/admin')).toBeNull();
    expect(buildLivePagePath('https://example.com')).toBeNull();
    expect(
      buildLivePagePath('/contacts', { tab: 'requirements', next: '//x' })
    ).toBe('/contacts?tab=requirements');
  });

  it('[CPL-020] stops after three rounds of tool calls and still shows what was found', async () => {
    const call =
      '{"task":"Loop","calls":[{"tool":"find_records","args":{"entity":"contacts"}}]}';
    const { events, input, model } = setup([call, call, call, call, call]);
    await runLiveTurn(input);
    expect(model).toHaveBeenCalledTimes(4);
    expect(events.at(-2)?.type).toBe('result');
  });

  it('[CPL-020] emits nothing more once the turn is stopped', async () => {
    const controller = new AbortController();
    const { events, input } = setup(
      [
        '{"task":"Find","calls":[{"tool":"find_records","args":{"entity":"contacts"}}]}',
      ],
      {
        signal: controller.signal,
        records: vi.fn(async () => {
          controller.abort();
          return found(['Asha']);
        }),
      }
    );
    await runLiveTurn(input);
    expect(
      events.some((event) => event.type === 'result' || event.type === 'done')
    ).toBe(false);
  });

  it('[CPL-021] recognises what belongs to the existing Helper', () => {
    expect(
      isLiveDelegated('Remind me to call Asha tomorrow at 10 am', [])
    ).toBe(true);
    expect(isLiveDelegated('List the buyers of Meridian Park', [])).toBe(false);
    expect(isLiveDelegated('Schedule a follow-up with Varun Somani', [])).toBe(
      true
    );
  });

  it('[CPL-020] opens one row by its handle', () => {
    const built = buildLiveResult(
      { title: 'Asha', groups: [], notes: [], open: { row: 'r1.2' } },
      [
        {
          id: 'r1',
          label: 'x',
          rows: found(['Asha', 'Bala']).records,
          total: 2,
        },
      ]
    );
    expect(built.open).toEqual({
      navigateTo: '/contacts?contactId=c2',
      label: 'Bala',
    });
  });

  const screen = [
    {
      entity: 'contacts',
      ids: ['c1', 'c2', 'c3'],
      heading: 'Buyers',
      source: 'find_records contacts text="Meridian Park"',
      total: 40,
    },
  ];
  const resultOf = (events: LiveEvent[]) => {
    const event = events.find((entry) => entry.type === 'result');
    if (event?.type !== 'result') throw new Error('no result');
    return event.result;
  };

  it('[CPL-026] links a capped list to its screen with the same filter', async () => {
    const reply = (args: object) => [
      JSON.stringify({ calls: [{ tool: 'find_records', args }] }),
      JSON.stringify({ final: { title: 't', groups: [{ from: 'r1' }] } }),
    ];
    const records = vi.fn(async () => found(['Asha'], 14));
    const exact = setup(
      reply({
        entity: 'contacts',
        text: 'Meridian',
        filters: { classification: 'buyer' },
      }),
      { records }
    );
    await runLiveTurn(exact.input);
    expect(resultOf(exact.events).groups[0]).toMatchObject({
      total: 14,
      seeAll: {
        navigateTo: '/contacts?classification=Buyer&search=Meridian&list=all',
        label: 'See all in Contacts',
      },
    });

    const loose = setup(
      reply({ entity: 'contacts', filters: { temperature: 'hot' } }),
      { records }
    );
    await runLiveTurn(loose.input);
    expect(resultOf(loose.events).groups[0].seeAll).toEqual({
      navigateTo: '/contacts?list=all',
      label: 'Open Contacts (not every filter carries over)',
    });
  });

  it('[CPL-026] offers no link when the whole list is shown', async () => {
    const { events, input } = setup([
      JSON.stringify({
        calls: [{ tool: 'find_records', args: { entity: 'contacts' } }],
      }),
      JSON.stringify({ final: { title: 't', groups: [{ from: 'r1' }] } }),
    ]);
    await runLiveTurn(input);
    expect(resultOf(events).groups[0].seeAll).toBeUndefined();
  });

  it('[CPL-027] narrows the list on screen to its own records', async () => {
    const { events, input, model } = setup(
      [
        JSON.stringify({
          calls: [
            {
              tool: 'find_records',
              args: {
                entity: 'contacts',
                within: 's1',
                filters: { created: { from: '2026-12-21' } },
              },
            },
          ],
        }),
        JSON.stringify({ final: { title: 't', groups: [{ from: 'r1' }] } }),
      ],
      { message: 'only the ones from this week', screen }
    );
    await runLiveTurn(input);
    const calls = vi.mocked(input.records).mock.calls;
    expect(calls[0][0]).toEqual({
      entity: 'contacts',
      ids: ['c1', 'c2', 'c3'],
    });
    expect(calls[1][0]).toMatchObject({
      ids: ['c1', 'c2', 'c3'],
      filters: { created: { from: '2026-12-21' } },
    });
    const [prompt] = model.mock.calls[0] as unknown as [string];
    expect(prompt).toContain('LIST ON SCREEN');
    expect(prompt).toContain('40 total');
    expect(prompt).toContain('1. Asha');
    expect(events.some((event) => event.type === 'navigate')).toBe(false);
  });

  it('[CPL-027] says so when only the rows on screen could be checked', async () => {
    const { events, input } = setup(
      [
        JSON.stringify({
          calls: [
            {
              tool: 'find_records',
              args: { entity: 'contacts', within: 's1' },
            },
          ],
        }),
        JSON.stringify({ final: { title: 't', groups: [{ from: 'r1' }] } }),
      ],
      { message: 'only the hot ones', screen }
    );
    await runLiveTurn(input);
    expect(resultOf(events).notes[0]).toMatch(
      /^Only the \d+ on screen were checked, out of 40\.$/
    );
  });

  it('[CPL-027] drafts messages to the people meant and sends nothing', async () => {
    const { events, input } = setup(
      [
        JSON.stringify({
          message: {
            rows: ['s1.1', 's1.2', 's1.2', 's1.99'],
            text: 'The site visit is on Sunday.',
          },
        }),
      ],
      {
        message: 'message the first two that the site visit is on Sunday',
        screen,
        chats: vi.fn(async () => new Map([['c1', 'v1']])),
      }
    );
    await runLiveTurn(input);
    const result = resultOf(events);
    expect(result.title).toBe('Message 2 people');
    expect(result.groups[0].items.map((item) => item.navigateTo)).toEqual([
      '/inbox?c=v1&draft=The%20site%20visit%20is%20on%20Sunday.',
      '/contacts?contactId=c2',
    ]);
    expect(result.notes[0]).toContain('Nothing has been sent');
    expect(input.helper).not.toHaveBeenCalled();
  });

  it('[CPL-027] names the record when an instruction points at the list', async () => {
    const { events, input } = setup(
      [JSON.stringify({ helper: true, about: ['s1.2'] })],
      {
        message: 'Schedule a site visit with the second one tomorrow at 5 pm',
        screen,
      }
    );
    await runLiveTurn(input);
    expect(input.helper).toHaveBeenCalledWith({
      message:
        'Schedule a site visit with the second one tomorrow at 5 pm (Bala)',
      entities: [{ kind: 'contact', id: 'c2', label: 'Bala' }],
    });
    expect(events.at(-2)).toMatchObject({ type: 'answer' });
  });

  it('[CPL-027] still hands over an instruction that names its own person', async () => {
    const { input, model } = setup([], {
      message:
        'Schedule a site visit with Ramesh about his budget tomorrow at 5 pm',
      screen,
    });
    await runLiveTurn(input);
    expect(model).not.toHaveBeenCalled();
    expect(input.helper).toHaveBeenCalledWith(undefined);
  });
});
