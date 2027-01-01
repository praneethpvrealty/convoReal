import { describe, expect, it, vi } from 'vitest';
import {
  buildLivePagePath,
  buildLiveResult,
  LIVE_ANSWER_TITLE,
  LIVE_BROADCAST_NOTE,
  LIVE_CHOICE_NOTE,
  LIVE_PARTIAL_NOTE,
  LIVE_SHARE_NOTE,
  buildLiveSystemPrompt,
  isLiveBroadcast,
  isLiveDelegated,
  isLiveShare,
  runLiveTurn,
  type LiveAgentInput,
} from './agent';
import { LIVE_CHOICE_RECENT, pendingCommandSaid } from './agent';
import {
  LIVE_COMMAND_DROP,
  LIVE_COMMAND_NOTE,
  LIVE_COMMAND_TAP,
  liveCommandCard,
  liveHistoryText,
} from './command-card';
import { LIVE_ENTITIES, liveEntity } from './catalog';
import { LIVE_INVOICE_WHO, type LiveInvoicePlan } from './invoice';
import { SCHEDULE_TIME_ASK, SCHEDULE_TIME_REPLY } from '../commands';
import {
  LIVE_NOTE_EMPTY,
  LIVE_NOTE_LONG,
  LIVE_NOTE_READ_ONLY,
  LIVE_NOTE_WAITING,
  LIVE_NOTE_WHO,
} from './note';
import type { LiveEvent } from './protocol';
import type { LivePeopleQuery, LivePerson } from './people';
import type { LiveRecordResult } from './records';
import type { PropertyInterestMatch } from '../property-interest';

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

/** Everyone asked about, as buyers with a clear link unless said otherwise. */
function knownAs(records: Record<string, Partial<LivePerson>>) {
  return vi.fn(async (query: LivePeopleQuery) =>
    query.contactIds.map((id) => ({
      id,
      name: `Contact ${id}`,
      phone: '+919800000001',
      role: 'Buyer',
      doNotContact: false,
      saidStop: false,
      updatesOff: false,
      closed: false,
      turnedDown: false,
      bulkOnly: false,
      namedIn: ['requirement'],
      ...records[id],
    }))
  );
}

function interestedIn(
  id: string,
  over: Partial<PropertyInterestMatch> = {}
): PropertyInterestMatch {
  return {
    propertyId: LISTING_ID,
    propertyTitle: 'Plot in Duo South County',
    propertyCode: 'PROP-2888',
    contactId: id,
    label: `Contact ${id}`,
    classification: 'Buyer',
    enquired: true,
    viewsCount: 0,
    shortlisted: false,
    visited: false,
    liked: false,
    interested: false,
    journeyStage: null,
    journeyStatus: null,
    lastAt: null,
    conversationId: null,
    ...over,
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
    audience: vi.fn(async () => ({ properties: [], matches: [], total: 0 })),
    people: knownAs({}),
    unreached: vi.fn(async () => null),
    delivery: vi.fn(async () => new Map()),
    sent: vi.fn(async () => ({ broadcasts: [], people: [], partial: false })),
    offer: vi.fn(async () => null),
    invoice: vi.fn(async () => ({ error: 'not set up' })),
    chats: vi.fn(async () => new Map<string, string>()),
    helper: vi.fn(async () => ({ reply: 'from the helper' })),
    ...overrides,
  };
  return { events, input, model };
}

function resultOf(events: LiveEvent[]) {
  const event = events.find((entry) => entry.type === 'result');
  if (event?.type !== 'result') throw new Error('no result');
  return event.result;
}

const confirmable = { reply: 'from the helper', tourId: 'add-property' };

const LISTING_ID = '99999999-9999-4999-8999-999999999999';
const listings = liveEntity('properties')!;

function foundListings(titles: string[]): LiveRecordResult {
  return {
    entity: listings,
    records: titles.map((title, index) => ({
      id: index ? `p${index + 1}` : LISTING_ID,
      title,
      subtitle: `PROP-${index + 1}`,
      navigateTo: `/inventory?propertyId=p${index + 1}`,
      matched: [],
    })),
    total: titles.length,
    ignored: [],
    partial: false,
  };
}

const BROADCAST_ASK =
  'Send a broadcast message checking the interest of all the contacts who showed interest in the Duo City property. Choose a right template message.';

function interested(total: number) {
  return vi.fn(async () => ({
    properties: [
      {
        id: LISTING_ID,
        title: 'Plot in Duo South County',
        code: 'PROP-2888',
        ownerName: null,
      },
    ],
    contacts: [],
    matches: ['Selva', 'Kiran'].map((label, index) => ({
      propertyId: LISTING_ID,
      propertyTitle: 'Plot in Duo South County',
      propertyCode: 'PROP-2888',
      contactId: `c${index + 1}`,
      label,
      classification: 'Buyer',
      enquired: true,
      viewsCount: 0,
      shortlisted: false,
      visited: false,
      liked: false,
      interested: false,
      journeyStage: null,
      journeyStatus: null,
      lastAt: null,
      conversationId: null,
    })),
    total,
  }));
}

function everyone(count: number, total = count) {
  return vi.fn(async () => ({
    properties: [],
    matches: Array.from({ length: count }, (_, index) =>
      interestedIn(`c${index + 1}`)
    ),
    total,
  }));
}

describe('Helper Live broadcasts, choices and answers', () => {
  it('[CPL-029] prepares a broadcast for everyone behind the interest answer and sends nothing', async () => {
    const audience = everyone(17);
    const { events, input, model } = setup(
      [
        JSON.stringify({
          task: 'Check in on Duo City',
          calls: [{ tool: 'who_engaged', args: { listing: 'Duo City' } }],
        }),
        JSON.stringify({
          task: 'Check in on Duo City',
          broadcast: {
            from: ['r1'],
            text: 'Are you still considering the plot in Duo South County?\nTell us and we will share the latest.',
          },
        }),
      ],
      { message: BROADCAST_ASK, interest: interested(17), audience }
    );
    await runLiveTurn(input);
    expect(model).toHaveBeenCalledTimes(2);
    expect(input.helper).not.toHaveBeenCalled();
    expect(audience).toHaveBeenCalledWith(
      expect.objectContaining({
        direction: 'contacts',
        propertyIds: [LISTING_ID],
        propertyProbe: null,
      })
    );
    const result = resultOf(events);
    expect(result.title).toBe('Broadcast to 17 people');
    expect(result.broadcast).toEqual({
      name: 'Check in on Duo City',
      message:
        'Are you still considering the plot in Duo South County? Tell us and we will share the latest.',
      contactIds: Array.from({ length: 17 }, (_, index) => `c${index + 1}`),
    });
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].heading).toBe('Who gets it');
    expect(result.groups[0].items).toHaveLength(17);
    expect(result.groups[0].items[16]).toEqual({
      label: 'Contact c17',
      subtitle: 'Buyer · Enquired · Plot in Duo South County',
      navigateTo: '/contacts?contactId=c17',
      ref: { entity: 'contacts', id: 'c17' },
      tick: true,
    });
    expect(result.notes).toEqual([LIVE_BROADCAST_NOTE]);
  });

  it('[CPL-029] still prepares the broadcast when the model reply is cut off, and says when people are left out', async () => {
    const { events, input } = setup(
      [
        JSON.stringify({
          calls: [{ tool: 'who_engaged', args: { listing: 'Duo City' } }],
        }),
        '{"task": "Check in", "broadc',
      ],
      {
        message: BROADCAST_ASK,
        interest: interested(900),
        audience: everyone(500, 900),
      }
    );
    await runLiveTurn(input);
    const result = resultOf(events);
    expect(result.title).toBe('Broadcast to 500 people');
    expect(result.broadcast?.message).toContain('Plot in Duo South County');
    expect(result.notes[1]).toMatch(/^Only the 500 most recent are included/);
  });

  it('[CPL-031] completes a reminder when the member answers the "when?" shown in the card', async () => {
    const { input, model } = setup([], {
      message: 'tomorrow at 5 pm',
      history: [
        { role: 'user', text: 'Schedule a site visit with Ramesh' },
        { role: 'assistant', text: SCHEDULE_TIME_ASK },
      ],
      helper: vi.fn(async () => confirmable),
    });
    await runLiveTurn(input);
    expect(model).not.toHaveBeenCalled();
    expect(input.helper).toHaveBeenCalledTimes(1);
  });

  it('[CPL-023] hands a spoken date that answers "when?" straight to the Helper', async () => {
    const { input, model } = setup([], {
      message: 'Schedule on Jan 4th 11:00 a.m.',
      history: [
        {
          role: 'user',
          text: 'schedule a meeting with Mr Mohan Rao regarding his joint venture property in Mysore road',
        },
        { role: 'assistant', text: SCHEDULE_TIME_REPLY },
      ],
      helper: vi.fn(async () => confirmable),
    });
    await runLiveTurn(input);
    expect(model).not.toHaveBeenCalled();
    expect(input.helper).toHaveBeenCalledTimes(1);
  });

  it('[CPL-029] leaves a reminder or a scheduled follow-up with many people to the existing Helper', async () => {
    for (const message of [
      'Remind me to follow up with all the buyers tomorrow at 10 am',
      'Schedule a call to check in with those leads',
    ]) {
      const { input, model } = setup([], {
        message,
        helper: vi.fn(async () => confirmable),
      });
      await runLiveTurn(input);
      expect(model).not.toHaveBeenCalled();
      expect(input.helper).toHaveBeenCalledTimes(1);
    }
    for (const message of [
      BROADCAST_ASK,
      'Check in with all the buyers of Meridian Park',
    ]) {
      const { input, model } = setup(['{"helper": true}'], { message });
      await runLiveTurn(input);
      expect(model).toHaveBeenCalledTimes(1);
    }
  });

  it('[CPL-029] treats one message to many people as a broadcast, not as a share or a single chat', () => {
    expect(isLiveBroadcast(BROADCAST_ASK)).toBe(true);
    expect(
      isLiveBroadcast('Check in with all the buyers of Meridian Park')
    ).toBe(true);
    expect(
      isLiveBroadcast('Can you send a message to everyone who viewed it')
    ).toBe(true);
    expect(isLiveBroadcast('Send a message to Ramesh')).toBe(false);
    expect(isLiveBroadcast('Share this listing with Ramesh')).toBe(false);
    expect(isLiveBroadcast('List the buyers of Meridian Park')).toBe(false);
  });

  it('[CPL-030] looks a named listing up instead of asking for a # selection', () => {
    const share = 'Share the Duo City property with Ramesh';
    expect(isLiveDelegated(share, [])).toBe(false);
    expect(
      isLiveDelegated(share, [
        { kind: 'property', id: LISTING_ID, label: 'Duo South County' },
      ])
    ).toBe(true);
  });

  it('[CPL-030] offers the closest records to tap when the name is not certain', async () => {
    const message = 'Share the Duo City property with Ramesh';
    const { events, input } = setup(
      [
        JSON.stringify({
          calls: [
            {
              tool: 'find_records',
              args: { entity: 'properties', text: 'duo' },
            },
          ],
        }),
        JSON.stringify({
          task: 'Share Duo City',
          choose: { from: 'r1', ask: 'Which listing did you mean?' },
        }),
      ],
      {
        message,
        records: vi.fn(async () =>
          foundListings(['Plot in Duo South County', 'Duo Heights 3 BHK'])
        ),
      }
    );
    await runLiveTurn(input);
    const result = resultOf(events);
    expect(result.title).toBe('Which listing did you mean?');
    expect(result.pick).toEqual({ task: message });
    expect(result.notes).toEqual([LIVE_CHOICE_NOTE]);
    expect(result.groups[0].items.map((item) => item.ref)).toEqual([
      { entity: 'properties', id: LISTING_ID },
      { entity: 'properties', id: 'p2' },
    ]);
    expect(input.helper).not.toHaveBeenCalled();
  });

  it('[CPL-030] carries on with the tapped record', async () => {
    const records = vi.fn(async () =>
      foundListings(['Plot in Duo South County'])
    );
    const shared = setup([], {
      message: 'Mark the Duo City property as sold',
      picked: { entity: 'properties', id: LISTING_ID },
      records,
      helper: vi.fn(async () => confirmable),
    });
    await runLiveTurn(shared.input);
    expect(records).toHaveBeenCalledWith({
      entity: 'properties',
      ids: [LISTING_ID],
    });
    expect(shared.model).not.toHaveBeenCalled();
    expect(shared.input.helper).toHaveBeenCalledWith({
      message: 'Mark the Duo City property as sold (Plot in Duo South County)',
      entities: [
        {
          kind: 'property',
          id: LISTING_ID,
          label: 'Plot in Duo South County',
        },
      ],
    });
    expect(shared.events[0]).toEqual({ type: 'answer', answer: confirmable });

    const interest = interested(2);
    const broadcast = setup(
      [
        JSON.stringify({
          calls: [{ tool: 'who_engaged', args: { row: 's1.1' } }],
        }),
        JSON.stringify({ broadcast: { from: ['r1'], text: 'Still keen?' } }),
      ],
      {
        message: BROADCAST_ASK,
        picked: { entity: 'properties', id: LISTING_ID },
        records,
        interest,
        audience: everyone(2),
      }
    );
    await runLiveTurn(broadcast.input);
    expect(broadcast.model).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('CHOSEN BY THE MEMBER FOR THIS TASK'),
      expect.any(String)
    );
    expect(interest).toHaveBeenCalledWith(
      expect.objectContaining({
        propertyIds: [LISTING_ID],
        propertyProbe: null,
      })
    );
    expect(resultOf(broadcast.events).broadcast?.contactIds).toEqual([
      'c1',
      'c2',
    ]);
  });

  it('[CPL-030] turns a "select it with #" answer into records to tap', async () => {
    const records = vi.fn(async () =>
      foundListings(['Plot in Duo South County', 'Duo Heights 3 BHK'])
    );
    const { events, input } = setup(['{"helper": true}'], {
      message: 'Forward the Duo City one to Ramesh',
      records,
      helper: vi.fn(async () => ({
        reply: 'Select one property with #, then ask me to share it.',
      })),
    });
    await runLiveTurn(input);
    const result = resultOf(events);
    expect(result.title).toBe('Which listing did you mean?');
    expect(result.text).toBeUndefined();
    expect(result.pick).toEqual({
      task: 'Forward the Duo City one to Ramesh',
    });
    expect(result.groups[0].items).toHaveLength(2);
  });

  it('[CPL-030] leaves an answer that only mentions & or # in passing as it is', async () => {
    const records = vi.fn(async () => found(['Site visit', 'Call']));
    for (const reply of [
      'Yes, you can share it with buyers who enquired.\n• Web: Inventory → Share → Select Contacts & Share → Listing audience',
      'Listing # 12 is the plot & villa project in Sarjapur.',
    ]) {
      const { events, input } = setup(['{"helper": true}'], {
        message: 'Share the Meridian Park listing with buyers who enquired',
        records,
        helper: vi.fn(async () => ({ reply })),
      });
      await runLiveTurn(input);
      const result = resultOf(events);
      expect(result.text).toBe(reply);
      expect(result.pick).toBeUndefined();
    }
    expect(records).not.toHaveBeenCalled();

    for (const [reply, entity] of [
      [
        'Select one calendar event with &, then ask me to mark it completed.',
        'events',
      ],
      [
        'I could not find a contact named Ramesh. Pick them with @ and I will list the listings they showed interest in.',
        'contacts',
      ],
      [
        'Tell me which record to change: say the listing code, like PROP-1018, or type # for a listing or @ for a contact and pick it.',
        'properties',
      ],
    ]) {
      const asked = vi.fn(async () => found(['One', 'Two']));
      const { events, input } = setup(['{"helper": true}'], {
        message: 'Mark the visit done',
        records: asked,
        helper: vi.fn(async () => ({ reply })),
      });
      await runLiveTurn(input);
      expect(resultOf(events).pick).toEqual({ task: 'Mark the visit done' });
      expect(asked).toHaveBeenCalledWith(expect.objectContaining({ entity }));
    }
  });

  it('[CPL-030] carries the tapped record to the Helper when the model cannot answer', async () => {
    const records = vi.fn(async () =>
      foundListings(['Plot in Duo South County'])
    );
    const { events, input } = setup([], {
      message: 'Who is the owner?',
      picked: { entity: 'properties', id: LISTING_ID },
      records,
      model: vi.fn(async () => {
        throw new Error('no model key');
      }),
      helper: vi.fn(async () => confirmable),
    });
    await runLiveTurn(input);
    expect(input.helper).toHaveBeenCalledWith({
      message: 'Who is the owner? (Plot in Duo South County)',
      entities: [
        {
          kind: 'property',
          id: LISTING_ID,
          label: 'Plot in Duo South County',
        },
      ],
    });
    expect(events[0]).toEqual({ type: 'answer', answer: confirmable });
  });

  it('[CPL-031] shows a written answer in the Live card and hands over only what needs the chat', async () => {
    const plain = setup(['{"helper": true}'], {
      message: 'How do I add a property?',
      helper: vi.fn(async () => ({
        reply: 'Open Inventory and press Add property.',
        navigateTo: '/inventory',
      })),
    });
    await runLiveTurn(plain.input);
    expect(plain.events).toEqual([
      {
        type: 'result',
        result: {
          title: LIVE_ANSWER_TITLE,
          text: 'Open Inventory and press Add property.',
          groups: [
            {
              items: [{ label: 'Open Inventory', navigateTo: '/inventory' }],
            },
          ],
          notes: [],
        },
      },
      { type: 'done' },
    ]);

    for (const answer of [
      { reply: 'Follow the highlights.', tourId: 'add-property' },
      { reply: 'Not in the app yet.', unsupported: true as const },
      { reply: 'Only on the website.', coverage: 'web_only' as const },
    ]) {
      const handed = setup(['{"helper": true}'], {
        message: 'How do I add a property?',
        helper: vi.fn(async () => answer),
      });
      await runLiveTurn(handed.input);
      expect(handed.events[0]).toEqual({ type: 'answer', answer });
    }
  });
});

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

  it('[CPL-062] tells the model to read invoices that exist and never to claim one was sent', () => {
    const prompt = buildLiveSystemPrompt({
      pathname: '/pipelines',
      languageName: 'English',
      now: new Date('2027-01-01T06:00:00Z'),
    });
    expect(prompt).toContain('- invoices: Brokerage invoices raised on deals');
    expect(prompt).toContain(
      'Use find_records on invoices (status "unpaid" covers issued and sent'
    );
    expect(prompt).toContain('Never say an invoice was sent, issued or paid.');
  });

  it('[CPL-061] tells the model a request to call someone is answered with their row', () => {
    const prompt = buildLiveSystemPrompt({
      pathname: '/contacts',
      languageName: 'English',
      now: new Date('2027-01-01T06:00:00Z'),
    });
    expect(prompt).toContain('"Call / phone / ring <person>"');
    expect(prompt).toContain('has a Call button that dials');
    expect(prompt).toContain('You never see or say a phone number.');
    for (const entity of LIVE_ENTITIES) {
      expect(entity.select).not.toMatch(/phone/i);
    }
  });

  it('[CPL-060] tells the model a part of the city was searched by its localities', async () => {
    const { input, model } = setup(
      [
        '{"task":"Listings","calls":[{"tool":"find_records","args":{"entity":"properties","text":"North Bangalore","filters":{"type":"commercial"}}}]}',
        '{"final":{"title":"1 commercial listing in North Bangalore","groups":[{"from":"r1"}],"notes":[]}}',
      ],
      {
        message: 'Show commercial properties in North Bangalore',
        records: vi.fn(async () => ({
          ...foundListings(['Shop in Hebbal']),
          zones: ['North Bengaluru'],
        })),
      }
    );
    await runLiveTurn(input);
    expect(input.records).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(model.mock.calls[1])).toContain(
      'North Bengaluru was searched by every locality it covers'
    );
    expect(
      buildLiveSystemPrompt({
        pathname: '/inventory',
        languageName: 'English',
        now: new Date('2027-01-01T06:00:00Z'),
      })
    ).toContain('the app searches every locality it covers');
  });

  it('[CPL-060] does not offer the list screen as the same list for a part of the city', async () => {
    const { events, input } = setup(
      [
        '{"task":"Listings","calls":[{"tool":"find_records","args":{"entity":"properties","text":"North Bangalore","filters":{"type":"villa"}}}]}',
        '{"final":{"title":"1 villa in North Bangalore","groups":[{"from":"r1"}],"notes":[]}}',
      ],
      {
        message: 'Show villas in North Bangalore',
        records: vi.fn(async () => ({
          ...foundListings(['Villa in Hebbal']),
          total: 14,
          zones: ['North Bengaluru'],
        })),
      }
    );
    await runLiveTurn(input);
    const link = resultOf(events).groups[0].seeAll;
    expect(link?.label).toBe('Open Inventory (not every filter carries over)');
    expect(decodeURIComponent(link?.navigateTo ?? '')).not.toMatch(
      /north|bangalore/i
    );
    expect(link?.navigateTo).toContain('search=villa');

    const ruledOut = setup(
      [
        '{"task":"Listings","calls":[{"tool":"find_records","args":{"entity":"properties","text":"not in South Bangalore","filters":{"type":"villa"}}}]}',
        '{"final":{"title":"Villas outside the south","groups":[{"from":"r1"}],"notes":[]}}',
      ],
      {
        message: 'Show villas not in South Bangalore',
        records: vi.fn(async () => ({
          ...foundListings(['Villa in Hebbal']),
          total: 14,
        })),
      }
    );
    await runLiveTurn(ruledOut.input);
    const other = resultOf(ruledOut.events).groups[0].seeAll;
    expect(other?.label).toBe('Open Inventory (not every filter carries over)');
    expect(decodeURIComponent(other?.navigateTo ?? '')).not.toMatch(
      /south|bangalore/i
    );

    const locality = setup(
      [
        '{"task":"Listings","calls":[{"tool":"find_records","args":{"entity":"properties","text":"Hebbal"}}]}',
        '{"final":{"title":"Listings in Hebbal","groups":[{"from":"r1"}],"notes":[]}}',
      ],
      {
        message: 'Show listings in Hebbal',
        records: vi.fn(async () => ({
          ...foundListings(['Villa in Hebbal']),
          total: 14,
        })),
      }
    );
    await runLiveTurn(locality.input);
    expect(resultOf(locality.events).groups[0].seeAll).toEqual({
      navigateTo: '/inventory?search=Hebbal&list=all',
      label: 'See all in Inventory',
    });
  });

  it('[CPL-060] does not call a cut search of a part of the city the whole answer', async () => {
    const { events, input, model } = setup(
      [
        '{"task":"Buyers","calls":[{"tool":"find_records","args":{"entity":"contacts","text":"North Bangalore"}}]}',
        '{"final":{"title":"2 buyers in North Bangalore","groups":[{"from":"r1"}],"notes":[]}}',
      ],
      {
        message: 'Which buyers are looking in North Bangalore',
        records: vi.fn(async () => ({
          ...found(['Asha', 'Bala']),
          zones: ['North Bengaluru'],
          partial: true,
        })),
      }
    );
    await runLiveTurn(input);
    const told = JSON.stringify(model.mock.calls[1]);
    expect(told).toContain('this is not the whole answer for that part');
    expect(told).not.toContain('searched by every locality it covers');
    const result = events.find((event) => event.type === 'result');
    expect(result?.type === 'result' && result.result.notes).toEqual([
      LIVE_PARTIAL_NOTE,
    ]);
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
      helper: vi.fn(async () => confirmable),
    });
    await runLiveTurn(input);
    expect(model).not.toHaveBeenCalled();
    expect(events).toEqual([
      { type: 'answer', answer: confirmable },
      { type: 'done' },
    ]);
  });

  it('[CPL-021] hands a how-to question and an unreadable model reply to the existing Helper', async () => {
    const howTo = setup(['{"helper": true}'], {
      message: 'How do I add a property?',
      helper: vi.fn(async () => confirmable),
    });
    await runLiveTurn(howTo.input);
    expect(howTo.events[0]).toEqual({ type: 'answer', answer: confirmable });

    const broken = setup(['not json at all'], {
      message: 'Who are my hot buyers?',
      helper: vi.fn(async () => confirmable),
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

  it('[CPL-049] lists a record once, and says which other list holds it', () => {
    const { result } = buildLiveResult(
      {
        title: 'Buyers',
        groups: [
          { from: 'r1', heading: 'Showed interest' },
          { from: 'r2', heading: 'Mention it in notes' },
        ],
      },
      [
        {
          id: 'r1',
          label: 'x',
          entity: 'contacts',
          rows: found(['Asha', 'Bala']).records,
          total: 2,
        },
        {
          id: 'r2',
          label: 'y',
          entity: 'contacts',
          rows: found(['Asha', 'Bala', 'Charu']).records,
          total: 40,
        },
      ]
    );
    expect(
      result.groups.map((group) => group.items.map((item) => item.label))
    ).toEqual([['Asha', 'Bala'], ['Charu']]);
    expect(result.groups[0].items[0].subtitle).toBe(
      'Buyer · Also: Mention it in notes'
    );
    expect(result.groups[1].total).toBe(38);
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
        helper: vi.fn(async () => confirmable),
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

const SHARE_ASK =
  'Send Nyanappanahalli property details to Chetan Kumar agent.';
const NOW = new Date('2026-12-22T14:11:30Z');

function shareRecords() {
  return vi.fn(async (query: { entity: string }) =>
    query.entity === 'properties'
      ? foundListings(['60x40 Semi-Commercial Plot in BTM 4th Stage'])
      : found(['Chetan kumar'])
  );
}

describe('Helper Live uses the Share screen the app already has', () => {
  it('[CPL-034] opens Share with the listing and the person picked instead of writing its own message', async () => {
    const records = shareRecords();
    const { events, input } = setup(
      [
        JSON.stringify({
          task: 'Find the listing and the agent',
          calls: [
            {
              tool: 'find_records',
              args: { entity: 'properties', text: 'Nyanappanahalli' },
            },
            {
              tool: 'find_records',
              args: {
                entity: 'contacts',
                text: 'Chetan Kumar',
                filters: { classification: 'Agent' },
              },
            },
          ],
        }),
        JSON.stringify({
          task: 'Share with Chetan',
          share: { listing: 'r1.1', to: ['r2.1'] },
        }),
      ],
      { message: SHARE_ASK, records, now: NOW }
    );
    await runLiveTurn(input);
    const result = resultOf(events);
    expect(result.share).toEqual({
      navigateTo: `/inventory?sharePropertyId=${LISTING_ID}&shareContactIds=c1&copilotAction=live-${NOW.getTime().toString(36)}`,
    });
    expect(result.title).toBe(
      'Share 60x40 Semi-Commercial Plot in BTM 4th Stage with Chetan kumar'
    );
    expect(result.notes).toEqual([LIVE_SHARE_NOTE]);
    expect(result.groups.map((group) => group.heading)).toEqual([
      'Listing',
      'Who gets it',
    ]);
    expect(input.helper).not.toHaveBeenCalled();
    expect(input.chats).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain('draft=');
  });

  it('[CPL-034] opens Share with no one picked, or on the listing audience, when no person is named', async () => {
    const plain = setup(
      [
        JSON.stringify({
          calls: [
            { tool: 'find_records', args: { entity: 'properties', text: 'x' } },
          ],
        }),
        JSON.stringify({ share: { listing: 'r1.1' } }),
      ],
      { message: 'Share the BTM plot', records: shareRecords(), now: NOW }
    );
    await runLiveTurn(plain.input);
    expect(resultOf(plain.events).share?.navigateTo).toBe(
      `/inventory?sharePropertyId=${LISTING_ID}&copilotAction=live-${NOW.getTime().toString(36)}`
    );

    const audience = setup(
      [
        JSON.stringify({
          calls: [
            { tool: 'find_records', args: { entity: 'properties', text: 'x' } },
          ],
        }),
        JSON.stringify({ share: { listing: 'r1.1', audience: true } }),
      ],
      {
        message: 'Share the BTM plot with everyone who enquired about it',
        records: shareRecords(),
        now: NOW,
      }
    );
    await runLiveTurn(audience.input);
    expect(resultOf(audience.events).share?.navigateTo).toContain(
      '&shareAudience=1&'
    );
  });

  it('[CPL-034] takes only a listing to share and only contacts as recipients', async () => {
    const { events, input } = setup(
      [
        JSON.stringify({
          calls: [
            { tool: 'find_records', args: { entity: 'contacts', text: 'x' } },
            { tool: 'find_records', args: { entity: 'properties', text: 'x' } },
          ],
        }),
        JSON.stringify({ share: { listing: 'r1.1', to: ['r2.1'] } }),
      ],
      { message: SHARE_ASK, records: shareRecords(), now: NOW }
    );
    await runLiveTurn(input);
    const result = resultOf(events);
    expect(result.share).toBeUndefined();
    expect(result.title).toBe('Here is what I found');

    const mixed = setup(
      [
        JSON.stringify({
          calls: [
            { tool: 'find_records', args: { entity: 'properties', text: 'x' } },
          ],
        }),
        JSON.stringify({ share: { listing: 'r1.1', to: ['r1.1', 'r9.4'] } }),
      ],
      { message: SHARE_ASK, records: shareRecords(), now: NOW }
    );
    await runLiveTurn(mixed.input);
    expect(resultOf(mixed.events).share?.navigateTo).not.toContain(
      'shareContactIds'
    );
  });

  it('[CPL-034] a share request about a tapped listing still finds the person, and a named PROP code is not handed over early', async () => {
    const records = shareRecords();
    const tapped = setup(
      [
        JSON.stringify({
          calls: [
            {
              tool: 'find_records',
              args: { entity: 'contacts', text: 'Chetan Kumar' },
            },
          ],
        }),
        JSON.stringify({ share: { listing: 's1.1', to: ['r1.1'] } }),
      ],
      {
        message: 'Share a Vijaya Bank Layout listing with Chetan Kumar (agent)',
        picked: { entity: 'properties', id: LISTING_ID },
        records,
        now: NOW,
      }
    );
    await runLiveTurn(tapped.input);
    expect(tapped.input.helper).not.toHaveBeenCalled();
    expect(resultOf(tapped.events).share?.navigateTo).toContain(
      `sharePropertyId=${LISTING_ID}&shareContactIds=c1`
    );

    const coded = setup(['{"helper": true}'], {
      message: 'Share PROP-3011 with Chetan Kumar',
      entities: [{ kind: 'property', id: LISTING_ID, label: 'PROP-3011' }],
    });
    await runLiveTurn(coded.input);
    expect(coded.model).toHaveBeenCalledTimes(1);
  });

  it('[CPL-036] "send this to Chetan" on a listing’s own screen shares that listing without searching for it', async () => {
    const records = shareRecords();
    const { events, input, model } = setup(
      [
        JSON.stringify({
          calls: [
            {
              tool: 'find_records',
              args: { entity: 'contacts', text: 'Chetan Kumar' },
            },
          ],
        }),
        JSON.stringify({ share: { listing: 'o1.1', to: ['r1.1'] } }),
      ],
      {
        message: 'Send this to Chetan Kumar',
        open: { entity: 'properties', id: LISTING_ID },
        records,
        now: NOW,
      }
    );
    await runLiveTurn(input);
    expect(records).toHaveBeenCalledWith({
      entity: 'properties',
      ids: [LISTING_ID],
    });
    expect(model).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining("OPEN ON THE MEMBER'S SCREEN"),
      expect.any(String)
    );
    expect(model).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('r1 = '),
      expect.any(String)
    );
    expect(resultOf(events).share?.navigateTo).toContain(
      `sharePropertyId=${LISTING_ID}&shareContactIds=c1`
    );
    expect(input.helper).not.toHaveBeenCalled();
  });

  it('[CPL-036] hands the open listing to the Helper’s share card when the model cannot answer, and ignores a record that is not the member’s', async () => {
    const failed = setup([], {
      message: 'Send this to Chetan Kumar',
      open: { entity: 'properties', id: LISTING_ID },
      records: shareRecords(),
      model: vi.fn(async () => {
        throw new Error('no model');
      }),
      helper: vi.fn(async () => confirmable),
    });
    await runLiveTurn(failed.input);
    expect(failed.input.helper).toHaveBeenCalledWith({
      message:
        'Send this to Chetan Kumar (60x40 Semi-Commercial Plot in BTM 4th Stage)',
      entities: [
        {
          kind: 'property',
          id: LISTING_ID,
          label: '60x40 Semi-Commercial Plot in BTM 4th Stage',
        },
      ],
    });

    const foreign = setup(['{"helper": true}'], {
      message: 'Send this to Chetan Kumar',
      open: { entity: 'properties', id: LISTING_ID },
      records: vi.fn(async () => ({ ...foundListings([]), total: 0 })),
    });
    await runLiveTurn(foreign.input);
    expect(foreign.model).toHaveBeenCalledWith(
      expect.not.stringContaining("OPEN ON THE MEMBER'S SCREEN"),
      expect.any(String)
    );
  });

  it('[CPL-034] a listing the member selected is given to the model by id, never searched for by name', async () => {
    const records = shareRecords();
    const { events, input, model } = setup(
      [
        JSON.stringify({
          calls: [
            {
              tool: 'find_records',
              args: { entity: 'contacts', text: 'Chetan Kumar' },
            },
          ],
        }),
        JSON.stringify({ share: { listing: 'o1.1', to: ['r1.1'] } }),
      ],
      {
        message: 'Share PROP-3011 with Chetan Kumar',
        entities: [{ kind: 'property', id: LISTING_ID, label: 'PROP-3011' }],
        records,
        now: NOW,
      }
    );
    await runLiveTurn(input);
    expect(records).toHaveBeenCalledWith({
      entity: 'properties',
      ids: [LISTING_ID],
    });
    expect(model).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('SELECTED BY THE MEMBER'),
      expect.any(String)
    );
    expect(resultOf(events).share?.navigateTo).toContain(
      `sharePropertyId=${LISTING_ID}&shareContactIds=c1`
    );
    expect(input.helper).not.toHaveBeenCalled();
  });

  it('[CPL-034] falls back to the app’s own share card when the model cannot answer', async () => {
    const { events, input } = setup([], {
      message: 'Share PROP-3011 with Chetan Kumar',
      entities: [{ kind: 'property', id: LISTING_ID, label: 'PROP-3011' }],
      model: vi.fn(async () => {
        throw new Error('no model');
      }),
      helper: vi.fn(async () => confirmable),
    });
    await runLiveTurn(input);
    expect(events[0]).toEqual({ type: 'answer', answer: confirmable });
  });

  it('[CPL-034] tells the model to use Share, broadcasts and confirm cards rather than its own text', () => {
    const prompt = buildLiveSystemPrompt({
      pathname: '/inventory',
      languageName: 'English',
      now: NOW,
    });
    expect(prompt).toContain('WHAT THE APP ALREADY DOES');
    expect(prompt).toContain('"share": {"listing": "r1.1", "to": ["r2.1"]}');
    expect(prompt).toContain(
      'Never use "message" to send a listing or its details'
    );
    expect(prompt).toContain('filters {"classification": that word}');
    expect(isLiveShare(SHARE_ASK)).toBe(true);
    expect(isLiveShare('How do I share a property?')).toBe(false);
  });

  it('[CPL-030] a tap carries the whole task the model restated, not only the last words spoken', async () => {
    const { events, input } = setup(
      [
        JSON.stringify({
          calls: [
            {
              tool: 'find_records',
              args: { entity: 'properties', text: 'Vijaya Bank Layout' },
            },
          ],
        }),
        JSON.stringify({
          choose: {
            from: 'r1',
            ask: 'Which Vijaya Bank Layout property?',
            carry:
              'Share a Vijaya Bank Layout listing with Chetan Kumar (agent)',
          },
        }),
      ],
      {
        message: 'Chetan Kumar',
        records: vi.fn(async () => foundListings(['Plot A', 'Plot B'])),
      }
    );
    await runLiveTurn(input);
    expect(resultOf(events).pick).toEqual({
      task: 'Share a Vijaya Bank Layout listing with Chetan Kumar (agent)',
    });
  });
});

const INVOICE_ASK =
  'Can you raise the invoice to Asha for the purchase of site number 7 Lake Road for full 1% of 8 Cr?';
const INVOICE_STEPS = JSON.stringify({
  calls: [{ tool: 'find_records', args: { entity: 'contacts', text: 'Asha' } }],
});
const INVOICE_REPLY = JSON.stringify({
  task: 'Invoice Asha',
  invoice: {
    contact: 'r1.1',
    property: 'Site No. 7, Lake Road',
    value: '8 Cr',
    percent: 1,
    side: 'buyer',
  },
});
const invoicePlan = (): LiveInvoicePlan => ({
  invoice: { contactId: 'c1', value: 80000000, percent: 1 },
  customer: { label: 'Asha' },
  listing: null,
  deal: null,
  brokerage: 800000,
  basis: { value: 80000000, percent: 1 },
  sharePercent: 100,
  discount: 0,
  taxable: 800000,
  cgst: 72000,
  sgst: 72000,
  igst: 0,
  gstRate: 18,
  total: 944000,
  notes: [],
});

describe('a brokerage invoice in Helper Live', () => {
  it('[CPL-052] prepares a draft for a property that is not in the inventory', async () => {
    const invoice = vi.fn(async () => invoicePlan());
    const { events, input } = setup([INVOICE_STEPS, INVOICE_REPLY], {
      message: INVOICE_ASK,
      records: vi.fn(async () => found(['Asha'])),
      invoice,
    });
    await runLiveTurn(input);
    expect(invoice).toHaveBeenCalledWith({
      contactId: 'c1',
      property: 'Site No. 7, Lake Road',
      value: 80000000,
      percent: 1,
      side: 'buyer',
    });
    expect(resultOf(events).invoice).toEqual(invoicePlan().invoice);
    expect(input.helper).not.toHaveBeenCalled();
  });

  it('[CPL-052] keeps the invoice going when the member corrects it', async () => {
    const { input, model } = setup([INVOICE_STEPS, INVOICE_REPLY], {
      message: 'It is not in this list, use number 8 for now',
      history: [
        { role: 'user', text: INVOICE_ASK },
        { role: 'model', text: 'Which listing did you mean?' },
      ] as LiveAgentInput['history'],
      records: vi.fn(async () => found(['Asha'])),
      invoice: vi.fn(async () => invoicePlan()),
    });
    await runLiveTurn(input);
    expect(JSON.stringify(model.mock.calls[0])).toContain(
      'was just preparing an invoice'
    );
    expect(input.invoice).toHaveBeenCalled();
    expect(input.helper).not.toHaveBeenCalled();
  });

  it('[CPL-052] puts the GST the member asks for on the invoice', async () => {
    const invoice = vi.fn(async () => invoicePlan());
    const card = 'Invoice draft for Asha\n\nAmount\n• No GST';
    const { input, model } = setup(
      [
        INVOICE_STEPS,
        JSON.stringify({
          task: 'Add GST',
          invoice: {
            contact: 'r1.1',
            property: 'Site No. 7, Lake Road',
            value: '8 Cr',
            percent: 1,
            gst: 18,
          },
        }),
      ],
      {
        message: 'Select the GST also, 18% of GST.',
        history: [
          { role: 'user', text: INVOICE_ASK },
          { role: 'assistant', text: card },
          { role: 'user', text: 'Make it for the seller' },
          { role: 'assistant', text: card },
          { role: 'user', text: 'Use his full name' },
          { role: 'assistant', text: card },
        ],
        records: vi.fn(async () => found(['Asha'])),
        invoice,
      }
    );
    await runLiveTurn(input);
    expect(JSON.stringify(model.mock.calls[0])).toContain(
      'was just preparing an invoice'
    );
    expect(invoice).toHaveBeenCalledWith({
      contactId: 'c1',
      property: 'Site No. 7, Lake Road',
      value: 80000000,
      percent: 1,
      gst: 18,
    });
    expect(input.helper).not.toHaveBeenCalled();
    expect(
      buildLiveSystemPrompt({
        pathname: '/',
        languageName: 'English',
        now: NOW,
      })
    ).toContain('"gst"?: 18');
  });

  it('[CPL-052] takes an invoice asked for with GST as an invoice, not a record change', async () => {
    const invoice = vi.fn(async () => invoicePlan());
    const { input } = setup(
      [
        INVOICE_STEPS,
        JSON.stringify({
          task: 'Invoice Asha',
          invoice: { contact: 'r1.1', value: '8 Cr', percent: 1, gst: '18%' },
        }),
      ],
      {
        message:
          'Raise an invoice for Asha for site number 7 Lake Road at 1 percent of 8 Cr with 18% GST',
        records: vi.fn(async () => found(['Asha'])),
        invoice,
      }
    );
    await runLiveTurn(input);
    expect(invoice).toHaveBeenCalledWith({
      contactId: 'c1',
      value: 80000000,
      percent: 1,
      gst: 18,
    });
    expect(input.helper).not.toHaveBeenCalled();
  });

  it('[CPL-052] keeps a correction worded like a record change on the invoice', async () => {
    const invoice = vi.fn(async () => invoicePlan());
    const history: LiveAgentInput['history'] = [
      { role: 'user', text: INVOICE_ASK },
      { role: 'assistant', text: 'Invoice draft for Asha\n\nAmount\n• No GST' },
    ];
    const corrected = setup(
      [
        INVOICE_STEPS,
        JSON.stringify({
          task: 'Set GST',
          invoice: { contact: 'r1.1', value: '8 Cr', percent: 1, gst: 18 },
        }),
      ],
      {
        message: 'Set GST to 18 percent',
        history,
        records: vi.fn(async () => found(['Asha'])),
        invoice,
      }
    );
    await runLiveTurn(corrected.input);
    expect(invoice).toHaveBeenCalledWith(
      expect.objectContaining({ contactId: 'c1', gst: 18 })
    );
    expect(corrected.input.helper).not.toHaveBeenCalled();

    const other = setup([JSON.stringify({ helper: true })], {
      message: 'Change the price of Lake View villa to 5 Cr',
      history,
      invoice,
    });
    await runLiveTurn(other.input);
    expect(other.input.helper).toHaveBeenCalled();
    expect(invoice).toHaveBeenCalledTimes(1);
  });

  it('[CPL-052] shows what is missing without a button', async () => {
    const { events, input } = setup([INVOICE_STEPS, INVOICE_REPLY], {
      message: INVOICE_ASK,
      records: vi.fn(async () => found(['Asha'])),
      invoice: vi.fn(async () => ({ error: 'Say the value' })),
    });
    await runLiveTurn(input);
    expect(resultOf(events)).toMatchObject({ title: 'Say the value' });
    expect(resultOf(events).invoice).toBeUndefined();
  });

  it('[CPL-052] asks who it is for instead of saying invoices are not made', async () => {
    for (const reply of ['{"invoice": {}}', 'not json']) {
      const { events, input } = setup([reply], {
        message: 'Create a brokerage invoice',
      });
      await runLiveTurn(input);
      expect(resultOf(events).title).toBe(LIVE_INVOICE_WHO);
      expect(input.helper).not.toHaveBeenCalled();
    }
  });

  it('[CPL-052] lets the Helper answer a question worded like a request', async () => {
    const { input } = setup(['{"helper": true}'], {
      message: 'Should I raise an invoice before registration?',
    });
    await runLiveTurn(input);
    expect(input.helper).toHaveBeenCalled();
    expect(input.invoice).not.toHaveBeenCalled();
  });

  it('[CPL-053] says so when the listings offered are only the latest ones', async () => {
    const { events, input } = setup(['{"helper": true}'], {
      message: 'Mark site number 7 Lake Road as sold',
      records: vi.fn(async () => ({
        ...foundListings(['Corner site 8']),
        missingUnit: '7',
      })),
      helper: vi.fn(async () => ({
        reply: 'Type # to select the listing first.',
      })),
    });
    await runLiveTurn(input);
    expect(resultOf(events).title).toBe(LIVE_CHOICE_RECENT);
  });
});

describe('greeting cards', () => {
  const ASK =
    'Can you create a New Year Happy New Year card which we need to send it to my clients? This has to be from our Aryavarta Aryavarta Realty banner.';

  it('[CPL-054] opens Greetings and starts composing, without asking the model', async () => {
    const { events, input, model } = setup([], {
      message: ASK,
      now: new Date('2026-12-31T07:07:00Z'),
    });
    await runLiveTurn(input);
    expect(model).not.toHaveBeenCalled();
    expect(input.helper).not.toHaveBeenCalled();
    expect(events.map(({ type }) => type)).toEqual(['task', 'result', 'done']);
    const result = resultOf(events);
    expect(result.share).toMatchObject({ screen: 'Greetings', compose: true });
    expect(result.share?.navigateTo).toMatch(
      /^\/broadcasts\?tab=greetings&greeting=new_year&copilotAction=live-/
    );
    expect(result.summary).toContain('10 credits');
    expect(result.notes).toEqual(['Nothing is sent until you press Send.']);
  });

  it('[CPL-054] understands the ask in another language through the model', async () => {
    const { events, input } = setup(
      [
        '{"task": "Diwali card", "greeting": {"occasion": "diwali", "create": true}}',
      ],
      { message: 'मेरे ग्राहकों के लिए दिवाली का कार्ड बनाओ' }
    );
    await runLiveTurn(input);
    expect(resultOf(events)).toMatchObject({
      title: 'Diwali greeting card',
      share: { screen: 'Greetings', compose: true },
    });
  });

  it('[CPL-054] opens the composer without spending once records were read', async () => {
    const { events, input } = setup(
      [
        '{"task": "Card", "calls": [{"tool": "find_records", "args": {"entity": "contacts"}}]}',
        '{"task": "Card", "greeting": {"occasion": "diwali", "create": true}}',
      ],
      { message: 'दिवाली का कार्ड बनाओ' }
    );
    await runLiveTurn(input);
    expect(resultOf(events).share).toMatchObject({ screen: 'Greetings' });
    expect(resultOf(events).share).not.toHaveProperty('compose');
  });

  it('[CPL-054] tells a view-only member why it cannot', async () => {
    const { events, input } = setup([], { message: ASK, readOnly: true });
    await runLiveTurn(input);
    expect(resultOf(events).text).toContain('view-only access');
    expect(resultOf(events).share).toBeUndefined();
  });

  it('[CPL-054] tells the model which occasions the app knows', () => {
    const prompt = buildLiveSystemPrompt({
      pathname: '/dashboard',
      languageName: 'English',
      now: new Date('2026-12-31T07:07:00Z'),
    });
    expect(prompt).toContain('"greeting": {"occasion": "new_year"');
    expect(prompt).toContain('makar_sankranti');
  });
});

describe('a change waiting to be confirmed in Helper Live', () => {
  const meeting = {
    id: 'a1',
    type: 'create_event' as const,
    title: 'Meeting with Anand Rao',
    description: '',
    confirmLabel: 'Add to calendar',
    fields: [
      { label: 'When', value: 'Mon 4 Jan, 11:00 am' },
      { label: 'Place', value: 'Lake Road', previous: 'Hill Road' },
    ],
  };
  const drafted = (remaining = 19) => ({
    reply: 'Check the details and confirm.',
    actions: [meeting],
    commandMeter: { used: 20 - remaining, limit: 20, remaining, resetsOn: '' },
  });
  const ASK = 'Schedule a meeting with Anand Rao about his Lake Road land';
  const waiting = [
    { role: 'user' as const, text: ASK },
    {
      role: 'assistant' as const,
      text: liveHistoryText(
        liveCommandCard(meeting, 'Check and confirm.', { said: ASK })
      ),
    },
  ];

  it('[CPL-058] shows one drafted change as a card and keeps Live open', async () => {
    const { events, input, model } = setup([], {
      message: `${ASK} on 4 January at 11 am.`,
      commandCard: true,
      helper: vi.fn(async () => drafted()),
    });
    await runLiveTurn(input);
    expect(model).not.toHaveBeenCalled();
    expect(events.some((event) => event.type === 'answer')).toBe(false);
    const result = resultOf(events);
    expect(result).toMatchObject({
      title: 'Meeting with Anand Rao',
      summary: 'Check the details and confirm.',
      command: {
        id: 'a1',
        type: 'create_event',
        confirmLabel: 'Add to calendar',
        said: `${ASK} on 4 January at 11 am`,
      },
      notes: [LIVE_COMMAND_NOTE],
    });
    expect(result.groups[0].items).toEqual([
      { label: 'When', subtitle: 'Mon 4 Jan, 11:00 am' },
      { label: 'Place', subtitle: 'Lake Road (was Hill Road)' },
    ]);
  });

  it('[CPL-058] keeps the answer to "when?" with the instruction it completes', async () => {
    const { events, input } = setup([], {
      message: 'tomorrow at 5 pm',
      commandCard: true,
      history: [
        { role: 'user', text: 'Schedule a site visit with Ramesh' },
        { role: 'assistant', text: SCHEDULE_TIME_ASK },
      ],
      helper: vi.fn(async () => drafted()),
    });
    await runLiveTurn(input);
    expect(resultOf(events).command?.said).toBe(
      'Schedule a site visit with Ramesh tomorrow at 5 pm'
    );
  });

  it('[CPL-058] hands the card to the Helper panel for an app that cannot confirm it', async () => {
    const { events, input } = setup([], {
      message: `${ASK} tomorrow at 11 am`,
      helper: vi.fn(async () => drafted()),
    });
    await runLiveTurn(input);
    expect(events.map((event) => event.type)).toEqual(['answer', 'done']);
  });

  it('[CPL-058] says so on the card when few Helper commands are left', async () => {
    const { events, input } = setup([], {
      message: `${ASK} tomorrow at 11 am`,
      commandCard: true,
      helper: vi.fn(async () => drafted(3)),
    });
    await runLiveTurn(input);
    expect(resultOf(events).notes).toEqual([
      LIVE_COMMAND_NOTE,
      '3 of 20 Helper commands left this month.',
    ]);
  });

  it('[CPL-058] hands over several cards, a question of which record, and takes no corrections to a change of one', async () => {
    for (const answer of [
      { ...drafted(), actions: [meeting, { ...meeting, id: 'a2' }] },
      {
        ...drafted(),
        choices: [{ kind: 'contact', id: 'c1', label: 'Anand' }],
      },
    ]) {
      const { events, input } = setup([], {
        message: `${ASK} tomorrow at 11 am`,
        commandCard: true,
        helper: vi.fn(async () => answer as never),
      });
      await runLiveTurn(input);
      expect(events.map((event) => event.type)).toEqual(['answer', 'done']);
    }
    const { events, input } = setup([], {
      message: `${ASK} tomorrow at 11 am`,
      commandCard: true,
      helper: vi.fn(async () => ({
        ...drafted(),
        actions: [{ ...meeting, type: 'update_contact' as const }],
      })),
    });
    await runLiveTurn(input);
    const card = resultOf(events);
    expect(card.command).toEqual({
      id: 'a1',
      type: 'update_contact',
      confirmLabel: 'Add to calendar',
    });
    expect(
      pendingCommandSaid([
        { role: 'user', text: ASK },
        { role: 'assistant', text: liveHistoryText(card) },
      ])
    ).toBeNull();
  });

  it('[CPL-058] redrafts the waiting card from everything said when the member corrects it', async () => {
    const { events, input, model } = setup(
      ['{"helper": true, "revise": true}'],
      {
        message: 'Schedule on Jan 4th 11:00 a.m.',
        commandCard: true,
        draft: 'a0',
        history: waiting,
        helper: vi.fn(async () => drafted()),
      }
    );
    await runLiveTurn(input);
    expect(model).toHaveBeenCalledTimes(1);
    const revised = `${ASK}. Correction: Schedule on Jan 4th 11:00 a.m`;
    expect(input.helper).toHaveBeenCalledWith({
      message: revised,
      entities: [],
      replaces: 'a0',
    });
    expect(resultOf(events).command).toMatchObject({
      id: 'a1',
      said: revised,
    });
  });

  it('[CPL-058] keeps the record the model found in what the draft was asked', async () => {
    const find =
      '{"task": "Call Asha", "calls": [{"tool": "find_records", "args": {"entity": "contacts", "text": "Asha"}}]}';
    const { events, input } = setup(
      [find, '{"helper": true, "about": ["r1.1"]}'],
      {
        message: 'Asha asked for a callback on Friday, please take care of it',
        commandCard: true,
        draft: 'a0',
        records: vi.fn(async () => found(['Asha'])),
        helper: vi.fn(async () => drafted()),
      }
    );
    await runLiveTurn(input);
    expect(input.helper).toHaveBeenCalledWith({
      message:
        'Asha asked for a callback on Friday, please take care of it (Asha)',
      entities: [{ kind: 'contact', id: 'c1', label: 'Asha' }],
    });
    expect(resultOf(events).command?.said).toBe(
      'Asha asked for a callback on Friday, please take care of it (Asha)'
    );
  });

  it('[CPL-058] waits for a missing detail instead of asking for it all again', async () => {
    const LEAD = 'Add lead name Prajwal Kumar';
    const reply =
      'To add this contact I still need: Phone number. Say it all in one go, for example "Add contact Ramesh Kumar, 98450 12345, buyer". This did not use a command.';
    const first = setup([], {
      message: LEAD,
      commandCard: true,
      helper: vi.fn(async () => ({ reply })),
    });
    await runLiveTurn(first.input);
    const card = resultOf(first.events);
    expect(card).toEqual({
      title: 'Here is the answer',
      text: 'To add this contact I still need: Phone number. Say it now and I will add it to what you asked.',
      groups: [],
      notes: [],
      pending: LEAD,
    });

    const next = setup(['{"helper": true, "revise": true}'], {
      message: 'His number is 98450 12345',
      commandCard: true,
      history: [
        { role: 'user', text: LEAD },
        { role: 'assistant', text: liveHistoryText(card) },
      ],
      helper: vi.fn(async () => drafted()),
    });
    await runLiveTurn(next.input);
    expect(next.input.helper).toHaveBeenCalledWith({
      message: `${LEAD}. Correction: His number is 98450 12345`,
      entities: [],
    });
    expect(resultOf(next.events).command?.id).toBe('a1');

    const old = setup([], {
      message: LEAD,
      helper: vi.fn(async () => ({ reply })),
    });
    await runLiveTurn(old.input);
    expect(resultOf(old.events).text).toBe(reply);
    expect(resultOf(old.events).pending).toBeUndefined();
  });

  it('[CPL-058] never saves by voice: "confirm" and "cancel" are answered in words', async () => {
    for (const [reply, message] of [
      ['{"helper": true, "confirm": true}', LIVE_COMMAND_TAP],
      ['{"helper": true, "cancel": true}', LIVE_COMMAND_DROP],
    ]) {
      const { events, input } = setup([reply], {
        message: 'Yes, go ahead',
        commandCard: true,
        history: waiting,
      });
      await runLiveTurn(input);
      expect(input.helper).not.toHaveBeenCalled();
      expect(events).toEqual([{ type: 'error', message }, { type: 'done' }]);
    }
  });

  it('[CPL-058] treats a new request as new while a card waits', async () => {
    const { events, input } = setup(['{"helper": true}'], {
      message: 'Schedule a site visit with Kiran tomorrow at 4 pm',
      commandCard: true,
      draft: 'a0',
      history: waiting,
      helper: vi.fn(async () => drafted()),
    });
    await runLiveTurn(input);
    expect(input.helper).toHaveBeenCalledWith(undefined);
    expect(resultOf(events).command?.said).toBe(
      'Schedule a site visit with Kiran tomorrow at 4 pm'
    );
  });

  it('[CPL-058] finds the waiting card past words that got no card, and not past another result', () => {
    expect(pendingCommandSaid([])).toBeNull();
    expect(pendingCommandSaid(waiting.slice(0, 1))).toBeNull();
    expect(pendingCommandSaid(waiting)).toBe(ASK);
    expect(
      pendingCommandSaid([...waiting, { role: 'user', text: 'Confirm it' }])
    ).toBe(ASK);
    expect(
      pendingCommandSaid([
        ...waiting,
        { role: 'user', text: 'List my buyers' },
        { role: 'assistant', text: '3 buyers' },
      ])
    ).toBeNull();
  });
});

describe('a note on a client in Helper Live', () => {
  const NOTE_ID = '22222222-2222-4222-8222-222222222222';
  const ASK = 'Note that Asha wants possession by March';
  const reply =
    '{"task": "Note for Asha", "note": {"about": "r1.1", "text": "Wants possession by March."}}';
  const find =
    '{"task": "Note for Asha", "calls": [{"tool": "find_records", "args": {"entity": "contacts", "text": "Asha"}}]}';

  it('[CPL-059] drafts the note on the contact the model pointed at', async () => {
    const { events, input } = setup([find, reply], {
      message: ASK,
      noteCard: true,
      newId: () => NOTE_ID,
      records: vi.fn(async () => found(['Asha'])),
    });
    await runLiveTurn(input);
    expect(input.helper).not.toHaveBeenCalled();
    const card = resultOf(events);
    expect(card.title).toBe('Note for Asha');
    expect(card.text).toBe('Wants possession by March.');
    expect(card.notes).toEqual([LIVE_NOTE_WAITING]);
    expect(card.note).toMatchObject({
      id: NOTE_ID,
      text: 'Wants possession by March.',
    });
    expect(card.note?.contactId).toBeTruthy();
  });

  it('[CPL-059] asks who or what when the model could not say, and tells a viewer why not', async () => {
    const who = setup(['{"note": {"text": "Wants possession by March."}}'], {
      message: 'Note that he wants possession by March',
      noteCard: true,
    });
    await runLiveTurn(who.input);
    expect(resultOf(who.events)).toEqual({
      title: LIVE_NOTE_WHO,
      groups: [],
      notes: [],
    });

    const listing = setup([find, reply.replace('r1.1', 'r9.1')], {
      message: ASK,
      noteCard: true,
      records: vi.fn(async () => found(['Asha'])),
    });
    await runLiveTurn(listing.input);
    expect(resultOf(listing.events).title).toBe(LIVE_NOTE_WHO);

    const empty = setup([find, '{"note": {"about": "r1.1", "text": " "}}'], {
      message: ASK,
      noteCard: true,
      records: vi.fn(async () => found(['Asha'])),
    });
    await runLiveTurn(empty.input);
    expect(resultOf(empty.events).title).toBe(LIVE_NOTE_EMPTY);

    const long = setup(
      [find, `{"note": {"about": "r1.1", "text": "${'word '.repeat(90)}"}}`],
      {
        message: ASK,
        noteCard: true,
        records: vi.fn(async () => found(['Asha'])),
      }
    );
    await runLiveTurn(long.input);
    expect(resultOf(long.events)).toEqual({
      title: LIVE_NOTE_LONG,
      groups: [],
      notes: [],
    });

    const viewer = setup([find, reply], {
      message: ASK,
      noteCard: true,
      readOnly: true,
      records: vi.fn(async () => found(['Asha'])),
    });
    await runLiveTurn(viewer.input);
    expect(resultOf(viewer.events)).toEqual({
      title: LIVE_NOTE_READ_ONLY,
      groups: [],
      notes: [],
    });
  });

  it('[CPL-059] hands the request to the Helper for an app that cannot show the card', async () => {
    const { events, input } = setup([find, reply], {
      message: ASK,
      records: vi.fn(async () => found(['Asha'])),
    });
    await runLiveTurn(input);
    expect(input.helper).toHaveBeenCalledWith({
      message: `${ASK} (Asha)`,
      entities: [{ kind: 'contact', id: 'c1', label: 'Asha' }],
    });
    expect(
      events.some((event) => event.type === 'result' && event.result.note)
    ).toBe(false);
  });

  it('[CPL-059] never saves by voice: "save it" is answered in words', async () => {
    const { events, input } = setup(['{"note": {"save": true}}'], {
      message: 'Yes, save it',
      noteCard: true,
      history: [
        { role: 'user', text: ASK },
        {
          role: 'assistant',
          text: `Note for Asha\nWants possession by March.\n${LIVE_NOTE_WAITING}`,
        },
      ],
    });
    await runLiveTurn(input);
    expect(events).toEqual([
      { type: 'error', message: LIVE_NOTE_WAITING },
      { type: 'done' },
    ]);
  });

  it('[CPL-059] tells the model what a note is and that only the button saves', () => {
    const prompt = buildLiveSystemPrompt({
      pathname: '/contacts',
      languageName: 'English',
      now: new Date('2027-01-01T06:00:00Z'),
    });
    expect(prompt).toContain('A NOTE ON A CLIENT');
    expect(prompt).toContain(
      '"note": {"about"?: "r1.1", "text": "...", "save"?: true}'
    );
    expect(prompt).toContain(LIVE_NOTE_WAITING);
  });
});
