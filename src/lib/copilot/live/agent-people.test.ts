import { describe, expect, it, vi } from 'vitest';
import {
  buildLiveSystemPrompt,
  isLiveBroadcast,
  isLiveFollowUp,
  LIVE_BROADCAST_NO_LINK,
  LIVE_OWN_WHATSAPP_NOTE,
  runLiveTurn,
  type LiveAgentInput,
} from './agent';
import { liveEntity } from './catalog';
import {
  LIVE_LIMITED_HEADING,
  type LivePeopleQuery,
  type LivePerson,
} from './people';
import { liveScreenGroups } from './results';
import {
  LIVE_FOLLOW_UP_LIMIT_NOTE,
  LIVE_FOLLOW_UP_NO_LINK,
  LIVE_FOLLOW_UP_NOTE,
  LIVE_FOLLOW_UP_RETRY,
  LIVE_NOBODY_TITLE,
} from './unreached';
import type { LiveUnreached } from './people-query';
import type { LiveEvent, LiveResult } from './protocol';
import type { LiveRecordQuery, LiveRecordResult } from './records';
import type { PropertyInterestMatch } from '../property-interest';

const LISTING = '99999999-9999-4999-8999-999999999999';
const OFFERED = '88888888-8888-4888-8888-888888888888';
const SENT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BUYERS_ASK =
  'Send a message to all the buyers of Meridian Park that the Harbour View owner has agreed to sell';
const FOLLOW_UP_ASK =
  'Send this from my personal WhatsApp to the people it didn’t reach';

function records(
  entity: string,
  rows: Array<{ id: string; title: string; subtitle?: string }>
): LiveRecordResult {
  return {
    entity: liveEntity(entity)!,
    records: rows.map((row) => ({
      subtitle: '',
      navigateTo: `/${entity}/${row.id}`,
      matched: entity === 'contacts' ? ['requirement'] : [],
      ...row,
    })),
    total: rows.length,
    ignored: [],
    partial: false,
  };
}

function match(
  contactId: string,
  over: Partial<PropertyInterestMatch> = {}
): PropertyInterestMatch {
  return {
    propertyId: LISTING,
    propertyTitle: 'Flat in Meridian Park',
    propertyCode: 'PROP-1',
    contactId,
    label: contactId,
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

function known(rows: Record<string, Partial<LivePerson>>) {
  return vi.fn(async (query: LivePeopleQuery) =>
    query.contactIds.map((id) => ({
      id,
      name: id,
      phone: '+919800000001',
      role: 'Buyer',
      doNotContact: false,
      saidStop: false,
      updatesOff: false,
      closed: false,
      turnedDown: false,
      bulkOnly: false,
      namedIn: [],
      ...rows[id],
    }))
  );
}

async function run(replies: unknown[], over: Partial<LiveAgentInput>) {
  const events: LiveEvent[] = [];
  const model = vi.fn(async () => {
    const reply = replies.shift();
    return typeof reply === 'string' ? reply : JSON.stringify(reply ?? {});
  });
  const input: LiveAgentInput = {
    message: BUYERS_ASK,
    pathname: '/dashboard',
    history: [],
    entities: [],
    languageName: 'English',
    emit: (event) => events.push(event),
    model,
    records: vi.fn(async () => records('contacts', [])),
    interest: vi.fn(async () => ({
      properties: [
        {
          id: LISTING,
          title: 'Flat in Meridian Park',
          code: 'PROP-1',
          ownerName: null,
        },
      ],
      contacts: [],
      matches: [match('Asha')],
      total: 1,
    })),
    audience: vi.fn(async () => ({
      properties: [],
      matches: [match('Asha')],
      total: 1,
    })),
    people: known({}),
    unreached: vi.fn(async () => null),
    delivery: vi.fn(async () => new Map()),
    sent: vi.fn(async () => ({ broadcasts: [], people: [], partial: false })),
    offer: vi.fn(async () => null),
    invoice: vi.fn(async () => ({ error: 'not set up' })),
    chats: vi.fn(async () => new Map<string, string>()),
    helper: vi.fn(async () => ({ reply: 'from the helper' })),
    ...over,
  };
  await runLiveTurn(input);
  const event = events.find((entry) => entry.type === 'result');
  return {
    input,
    model,
    result: (event?.type === 'result' ? event.result : null) as LiveResult,
  };
}

const rowsOf = (result: LiveResult, heading: string) =>
  result.groups
    .find((group) => group.heading === heading)
    ?.items.map((item) => `${item.label}: ${item.subtitle}`) ?? [];

describe('Helper Live broadcast audience', () => {
  const twoLists = [
    {
      calls: [
        { tool: 'who_engaged', args: { listing: 'Meridian Park' } },
        {
          tool: 'find_records',
          args: { entity: 'contacts', text: 'Meridian Park' },
        },
      ],
    },
    {
      task: 'Tell Meridian Park buyers',
      broadcast: { from: ['r1', 'r2'], text: 'The owner has agreed.' },
    },
  ];
  const lists: Partial<LiveAgentInput> = {
    records: vi.fn(async () =>
      records(
        'contacts',
        ['Asha', 'Bala', 'Charu', 'Dev', 'Esha', 'Farid', 'Gita'].map(
          (name) => ({ id: name, title: name })
        )
      )
    ),
    audience: vi.fn(async () => ({
      properties: [],
      matches: [match('Asha'), match('Hari', { sharedOnly: true })],
      total: 2,
    })),
  };

  it('[CPL-041] sends to the buyers alone and says who was left out and why', async () => {
    const people = known({
      Bala: { namedIn: ['requirement'] },
      Charu: { role: 'Agent', namedIn: ['requirement'] },
      Dev: { role: 'Owner', namedIn: ['requirement'] },
      Esha: { bulkOnly: true },
      Farid: { doNotContact: true, namedIn: ['requirement'] },
      Gita: { namedIn: ['area'] },
    });
    const { result } = await run(twoLists, { ...lists, people });

    expect(people).toHaveBeenCalledWith({
      contactIds: [
        'Asha',
        'Hari',
        'Bala',
        'Charu',
        'Dev',
        'Esha',
        'Farid',
        'Gita',
      ],
      propertyIds: [LISTING],
      phrases: ['Meridian Park'],
    });
    expect(result.title).toBe('Broadcast to 2 people');
    expect(result.broadcast?.contactIds).toEqual(['Asha', 'Bala']);
    expect(rowsOf(result, 'Who gets it')).toEqual([
      'Asha: Buyer · Enquired · Flat in Meridian Park',
      'Bala: Buyer · Requirement mentions “Meridian Park”',
    ]);
    expect(rowsOf(result, 'Weaker matches, not ticked')).toEqual([
      expect.stringMatching(/^Hari: Buyer · You shared it, no reply yet/),
      'Gita: Buyer · Area: “Meridian Park”',
    ]);
    expect(rowsOf(result, 'Left out')).toHaveLength(4);
    expect(result.summary).toBe(
      'I left out 1 agent, 1 owner, 1 known only from a bulk portal import and 1 marked Do not contact. Draft: “The owner has agreed.”'
    );
  });

  it('[CPL-043] checks the listing the message offers for people who turned it down', async () => {
    const people = known({ Asha: { turnedDown: true } });
    const { result } = await run(
      [
        { calls: [{ tool: 'who_engaged', args: { listing: 'Meridian' } }] },
        { broadcast: { from: ['r1'], text: 'Hi', about: 'o1.1' } },
      ],
      {
        people,
        open: { entity: 'properties', id: OFFERED },
        records: vi.fn(async () =>
          records('properties', [{ id: OFFERED, title: 'Harbour View' }])
        ),
      }
    );
    expect(people).toHaveBeenCalledWith(
      expect.objectContaining({ propertyIds: [OFFERED, LISTING] })
    );
    expect(result.title).toBe(LIVE_NOBODY_TITLE);
    expect(result.broadcast).toBeUndefined();
    expect(result.summary).toBe('I left out 1 who said not interested.');
  });

  it('[CPL-041] takes the role from earlier in the conversation when this task does not say it', async () => {
    const { result } = await run(
      [
        { calls: [{ tool: 'who_engaged', args: { listing: 'Meridian' } }] },
        { broadcast: { from: ['r1'], text: 'Hi', who: 'buyers' } },
      ],
      {
        message: 'Now send it to all of them',
        people: known({ Asha: { role: 'Agent' } }),
      }
    );
    expect(result.title).toBe(LIVE_NOBODY_TITLE);
    expect(result.summary).toBe('I left out 1 agent.');
  });

  it('[CPL-041] keeps to the role a list question asks for', async () => {
    const { input } = await run(
      [
        { calls: [{ tool: 'who_engaged', args: { listing: 'Meridian' } }] },
        { final: { title: 'Agents', groups: [{ from: 'r1' }] } },
      ],
      { message: 'Which agents viewed Meridian Park' }
    );
    expect(input.interest).toHaveBeenCalledWith(
      expect.objectContaining({ roles: ['Agent'] })
    );
  });
});

describe('Helper Live broadcast warnings', () => {
  const engaged = {
    calls: [{ tool: 'who_engaged', args: { listing: 'Meridian Park' } }],
  };
  const three = vi.fn(async () => ({
    properties: [],
    matches: [match('Asha'), match('Bala'), match('Charu')],
    total: 3,
  }));

  it('[CPL-047] unticks people under a marketing limit and says who missed or already had a broadcast', async () => {
    const sent = vi.fn(async () => ({
      broadcasts: [{ id: SENT, name: 'Update', at: '2026-12-25T06:00:00Z' }],
      people: (['arrived', 'failed'] as const).map((outcome, index) => ({
        contactId: ['Asha', 'Bala'][index],
        name: 'x',
        role: 'Buyer',
        outcome,
        broadcast: 'Update',
        at: '2026-12-25T06:00:00Z',
      })),
      partial: false,
    }));
    const { result } = await run(
      [engaged, { broadcast: { from: ['r1'], text: 'The owner agreed.' } }],
      {
        audience: three,
        sent,
        delivery: vi.fn(
          async () =>
            new Map([
              ['Asha', { missedLast: true }],
              [
                'Bala',
                {
                  missedLast: true,
                  limit: {
                    reason: 'WhatsApp marketing limit until 26 Dec',
                    warning: 'Careful.',
                  },
                },
              ],
            ])
        ),
      }
    );
    expect(sent).toHaveBeenCalledWith('Meridian Park');
    expect(result.broadcast?.contactIds).toEqual(['Asha', 'Charu']);
    expect(rowsOf(result, LIVE_LIMITED_HEADING)[0]).toContain(
      'WhatsApp marketing limit until 26 Dec'
    );
    expect(result.summary).toContain(
      '1 person under WhatsApp’s marketing limit is not ticked'
    );
    expect(result.summary).toContain(
      '1 person ticked did not get the last broadcast'
    );
    expect(result.summary).toContain(
      '2 people here were already sent a broadcast mentioning “Meridian Park” (1 went through).'
    );
  });

  it('[CPL-047] tells the model who past broadcasts went to', async () => {
    const { model } = await run(
      [
        { calls: [{ tool: 'who_was_sent', args: { text: 'Harbour View' } }] },
        { final: { title: 'Sent already', groups: [{ from: 'r1' }] } },
      ],
      {
        message: 'Who was told about Harbour View?',
        sent: vi.fn(async () => ({
          broadcasts: [
            { id: SENT, name: 'Update', at: '2026-12-25T06:00:00Z' },
          ],
          people: [
            {
              contactId: 'Asha',
              name: 'Asha',
              role: 'Buyer',
              outcome: 'failed' as const,
              broadcast: 'Update',
              at: '2026-12-25T06:00:00Z',
            },
          ],
          partial: false,
        })),
      }
    );
    const second = (model.mock.calls[1] as unknown as string[])[0];
    expect(second).toContain('Update (25 Dec)');
    expect(second).toContain('1 did not arrive');
  });

  it('[CPL-047] ends the message with the listing’s own facts and page, and says when it has none', async () => {
    const ask = async (offer: LiveAgentInput['offer']) =>
      run(
        [
          engaged,
          {
            calls: [
              {
                tool: 'find_records',
                args: { entity: 'properties', text: 'Harbour View' },
              },
            ],
          },
          {
            broadcast: {
              from: ['r1'],
              text: 'x'.repeat(900),
              about: 'r2.1',
            },
          },
        ],
        {
          records: vi.fn(async () =>
            records('properties', [{ id: OFFERED, title: 'Harbour View' }])
          ),
          offer,
        }
      );
    const offer = vi.fn(async () => ({
      facts: 'HV-1 · Available · ₹6.12 Cr',
      url: 'https://show.test/?property_id=HV-1',
    }));
    const linked = await ask(offer);
    expect(offer).toHaveBeenCalledWith(OFFERED, false);
    expect(linked.result.broadcast?.message).toHaveLength(700);
    expect(linked.result.broadcast?.message).toMatch(
      /x HV-1 · Available · ₹6\.12 Cr\. Photos and full details: https:\/\/show\.test\/\?property_id=HV-1$/
    );
    const bare = await ask(vi.fn(async () => null));
    expect(bare.result.notes).toContain(LIVE_BROADCAST_NO_LINK);
  });
});

describe('Helper Live personal WhatsApp follow-up', () => {
  const missed: LiveUnreached = {
    id: SENT,
    name: 'Harbour View update',
    message: 'The owner has agreed.',
    total: 34,
    followedUp: 1,
    people: ['Asha', 'Bala', 'Charu', 'Dev', 'Esha'].map((contactId) => ({
      contactId,
      reason: 'Did not arrive',
      strength: 'strong',
      ...(contactId === 'Dev'
        ? {
            reason: 'WhatsApp cannot reach this number',
            blocked: 'number' as const,
          }
        : {}),
    })),
  };
  const people = known({
    Bala: { role: 'Agent' },
    Charu: { saidStop: true },
    Esha: { bulkOnly: true },
  });
  const finder = (sent: string[]) =>
    vi.fn(async (query: LiveRecordQuery) =>
      query.entity === 'broadcasts'
        ? records(
            'broadcasts',
            sent.map((id) => ({ id, title: `Broadcast ${id}` }))
          )
        : records('properties', [{ id: OFFERED, title: 'Harbour View' }])
    );

  it('[CPL-044] knows the ways of asking for it, and does not take it for a broadcast or a share', () => {
    for (const message of [
      FOLLOW_UP_ASK,
      "Send today's Harbour View broadcast from my personal whatsapp to the ones who did not receive it",
      'Message the failed ones from my own number',
      'send the messages from the personal WhatsApp for the ones whose messages failed to reach their inbox because of the WhatsApp restrictions from business WhatsApp',
    ]) {
      expect(isLiveFollowUp(message)).toBe(true);
    }
    for (const message of [
      'Send this property to Kabir from my personal WhatsApp',
      'Which broadcasts failed',
      'I missed a call on my phone',
      'Share my number with Kabir, he did not get it',
      BUYERS_ASK,
    ]) {
      expect(isLiveFollowUp(message)).toBe(false);
    }
    expect(isLiveBroadcast(BUYERS_ASK)).toBe(true);
  });

  it('[CPL-044] finds the broadcast, leaves out agents, stops and dead numbers, and links the listing', async () => {
    const find = finder([SENT, 'b2']);
    const { result, model, input } = await run(
      [
        {
          calls: [
            {
              tool: 'find_records',
              args: { entity: 'properties', text: 'Harbour View' },
            },
          ],
        },
        { followUp: { broadcast: 'r1.1', listing: 'r2.1' } },
      ],
      {
        message: FOLLOW_UP_ASK,
        records: find,
        unreached: vi.fn(async () => missed),
        people,
      }
    );
    expect(find.mock.calls[0][0]).toMatchObject({
      entity: 'broadcasts',
      limit: 5,
    });
    expect(model).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('Broadcast b2'),
      expect.any(String)
    );
    expect(input.unreached).toHaveBeenCalledWith(SENT);
    expect(result.title).toBe('Message 1 person from your WhatsApp');
    expect(result.followUp).toEqual({
      broadcastId: SENT,
      name: 'Harbour View update',
      message: 'The owner has agreed.',
      listing: { id: OFFERED, title: 'Harbour View' },
    });
    expect(rowsOf(result, 'Who gets it')).toEqual([
      'Asha: Buyer · Did not arrive',
    ]);
    expect(rowsOf(result, 'Weaker matches, not ticked')).toEqual([
      'Esha: Buyer · Did not arrive · known only from a bulk portal import',
    ]);
    expect(result.summary).toBe(
      '“Harbour View update” did not reach 6 of 34. 1 already messaged. I left out 1 agent, 1 who asked to stop messages and 1 whose number WhatsApp cannot reach.'
    );
    expect(result.notes).toEqual([LIVE_FOLLOW_UP_NOTE]);
    expect(result.broadcast).toBeUndefined();
  });

  it('[CPL-045] leaves people under the marketing limit for the member to tick, and offers no chat during a retry', async () => {
    const capped = (contactId: string, reason: string) => ({
      contactId,
      reason,
      strength: 'strong' as const,
      warning: 'Only if they are expecting it.',
    });
    const retrying = {
      contactId: 'Charu',
      reason: 'WhatsApp rate limit, the business number is retrying',
      strength: 'strong' as const,
      blocked: 'limit' as const,
    };
    const some = await run([{ followUp: { broadcast: 'r1.1' } }], {
      message: `${FOLLOW_UP_ASK}, Bala included`,
      records: finder([SENT]),
      unreached: vi.fn(async () => ({
        ...missed,
        followedUp: 0,
        people: [
          missed.people[0],
          capped('Bala', 'WhatsApp marketing limit until 26 Dec, 10:00 am'),
          retrying,
        ],
      })),
      people: known({}),
    });
    expect(rowsOf(some.result, 'Who gets it')).toEqual([
      'Asha: Buyer · Did not arrive',
    ]);
    expect(rowsOf(some.result, LIVE_LIMITED_HEADING)).toEqual([
      'Bala: Buyer · WhatsApp marketing limit until 26 Dec, 10:00 am',
    ]);
    expect(rowsOf(some.result, 'Left out')).toEqual([
      'Charu: Buyer · WhatsApp rate limit, the business number is retrying',
    ]);
    expect(
      some.result.groups.at(-1)?.items.every((item) => item.tick == null)
    ).toBe(true);
    expect(some.result.summary).toMatch(
      /^1 person is under WhatsApp’s marketing limit\. .*I left out 1 waiting for a WhatsApp retry\.$/
    );
    expect(some.result.notes).toEqual([
      LIVE_FOLLOW_UP_NOTE,
      LIVE_FOLLOW_UP_NO_LINK,
      LIVE_FOLLOW_UP_LIMIT_NOTE,
    ]);

    const none = await run([{ followUp: { broadcast: 'r1.1' } }], {
      message: FOLLOW_UP_ASK,
      records: finder([SENT]),
      unreached: vi.fn(async () => ({
        ...missed,
        followedUp: 0,
        people: [capped('Bala', 'WhatsApp marketing limit')],
      })),
      people: known({}),
    });
    expect(none.result.title).toBe('Personal WhatsApp: tick who to message');
    expect(none.result.followUp?.broadcastId).toBe(SENT);
    expect(none.result.groups[0]).toMatchObject({
      heading: LIVE_LIMITED_HEADING,
      items: [{ tick: false, warning: 'Only if they are expecting it.' }],
      seeAll: {
        navigateTo: `/broadcasts/${SENT}`,
        label: LIVE_FOLLOW_UP_RETRY,
      },
    });
    expect(none.result.about).toEqual({ entity: 'broadcasts', id: SENT });
    expect(liveScreenGroups(none.result)).toEqual([
      expect.objectContaining({ entity: 'broadcasts', ids: [SENT] }),
    ]);
  });

  const OWN_ASK =
    'We need to send it from my personal WhatsApp, as a normal sharing option';

  it('[CPL-046] takes “send it from my personal WhatsApp” as the follow-up on the broadcast being discussed', async () => {
    for (const over of [
      { screen: [{ entity: 'broadcasts', ids: [SENT] }] },
      { open: { entity: 'broadcasts', id: SENT } },
      {
        history: [
          { role: 'user' as const, text: 'Why did the last broadcast fail?' },
        ],
      },
    ]) {
      const { result, input } = await run([{ helper: true }], {
        message: OWN_ASK,
        records: finder([SENT]),
        unreached: vi.fn(async () => missed),
        people,
        ...over,
      });
      expect(result.followUp?.broadcastId).toBe(SENT);
      expect(input.helper).not.toHaveBeenCalled();
      expect(input.chats).not.toHaveBeenCalled();
    }
  });

  it.each([
    [
      'the broadcast was only drafted',
      {
        message: OWN_ASK,
        history: [
          {
            role: 'user' as const,
            text: 'Broadcast the Meridian plot to all buyers',
          },
        ],
        screen: [{ entity: 'contacts', ids: ['Asha'] }],
      },
    ],
    [
      'the member names somebody',
      {
        message: 'Message Ravi personally',
        history: [
          { role: 'user' as const, text: 'Why did the last broadcast fail?' },
        ],
      },
    ],
    [
      'it is for one person',
      {
        message: 'Send it to Ravi from my personal WhatsApp',
        screen: [{ entity: 'broadcasts', ids: [SENT] }],
      },
    ],
    [
      'the member tagged a contact',
      {
        message: 'Send it from my personal WhatsApp',
        open: { entity: 'broadcasts', id: SENT },
        entities: [{ kind: 'contact' as const, id: 'Asha', label: 'Asha' }],
      },
    ],
  ])('[CPL-046] follows up no broadcast when %s', async (_, over) => {
    const { model, input } = await run([{ final: { title: 'x' } }], {
      records: finder([SENT]),
      unreached: vi.fn(async () => missed),
      people,
      ...over,
    });
    expect(input.unreached).not.toHaveBeenCalled();
    for (const [prompt] of model.mock.calls as unknown as string[][]) {
      expect(prompt).not.toContain('Finish with "followUp"');
    }
  });

  it('[CPL-046] still shares a listing the member names, with a broadcast on screen', async () => {
    const { input } = await run([{ helper: true }], {
      message: 'Send this property to Kabir from my personal WhatsApp',
      screen: [{ entity: 'broadcasts', ids: [SENT] }],
      records: finder([SENT]),
      unreached: vi.fn(async () => missed),
    });
    expect(input.unreached).not.toHaveBeenCalled();
  });

  it('[CPL-046] never opens the business inbox when the member’s own WhatsApp was asked for', async () => {
    const chats = vi.fn(async () => new Map([['Asha', 'v1']]));
    const { result } = await run(
      [
        {
          calls: [{ tool: 'find_records', args: { entity: 'contacts' } }],
        },
        { message: { rows: ['r1.1'], text: 'See you Sunday' } },
      ],
      {
        message: 'Message Asha from my personal WhatsApp',
        records: vi.fn(async () =>
          records('contacts', [{ id: 'Asha', title: 'Asha' }])
        ),
        chats,
      }
    );
    expect(chats).not.toHaveBeenCalled();
    expect(result.groups[0].items[0].navigateTo).toBe('/contacts/Asha');
    expect(result.summary).toContain('See you Sunday');
    expect(result.notes).toEqual([LIVE_OWN_WHATSAPP_NOTE]);

    const inbox = await run(
      [
        {
          calls: [{ tool: 'find_records', args: { entity: 'conversations' } }],
        },
        { message: { rows: ['r1.1'] } },
      ],
      {
        message: 'Message Asha from my personal WhatsApp',
        records: vi.fn(async () =>
          records('conversations', [{ id: 'v1', title: 'Asha' }])
        ),
      }
    );
    expect(JSON.stringify(inbox.result)).not.toContain('v1');
  });

  it('[CPL-044] uses the broadcast open on screen without looking for another', async () => {
    const find = finder([SENT]);
    const { result } = await run([{ followUp: { broadcast: 'o1.1' } }], {
      message: FOLLOW_UP_ASK,
      open: { entity: 'broadcasts', id: SENT },
      records: find,
      unreached: vi.fn(async () => missed),
      people,
    });
    expect(find).toHaveBeenCalledTimes(1);
    expect(find).toHaveBeenCalledWith({ entity: 'broadcasts', ids: [SENT] });
    expect(result.followUp?.broadcastId).toBe(SENT);
    expect(result.notes).toEqual([LIVE_FOLLOW_UP_NOTE, LIVE_FOLLOW_UP_NO_LINK]);
  });

  it('[CPL-044] asks which broadcast when the model cannot say, and never hands it to the Helper', async () => {
    const { result, input } = await run([{ helper: true }], {
      message: FOLLOW_UP_ASK,
      records: finder([SENT, 'b2']),
    });
    expect(input.helper).not.toHaveBeenCalled();
    expect(result.title).toBe('Which broadcast did you mean?');
    expect(result.pick).toEqual({ task: FOLLOW_UP_ASK });
    expect(result.groups[0].items[0].ref).toEqual({
      entity: 'broadcasts',
      id: SENT,
    });
  });

  it('[CPL-044] messages agents when everyone it did not reach is an agent', async () => {
    const { result } = await run([{ followUp: { broadcast: 'r1.1' } }], {
      message: FOLLOW_UP_ASK,
      records: finder([SENT]),
      unreached: vi.fn(async () => ({
        ...missed,
        people: missed.people.slice(0, 2),
      })),
      people: known({ Asha: { role: 'Agent' }, Bala: { role: 'Agent' } }),
    });
    expect(rowsOf(result, 'Who gets it')).toHaveLength(2);
  });

  it('[CPL-044] says so when nobody was missed or the words cannot be repeated', async () => {
    const nobody = await run([{ followUp: { broadcast: 'r1.1' } }], {
      message: FOLLOW_UP_ASK,
      records: finder([SENT]),
      unreached: vi.fn(async () => ({ ...missed, people: [], followedUp: 0 })),
    });
    expect(nobody.result.title).toBe(LIVE_NOBODY_TITLE);
    expect(nobody.result.text).toBe(
      'No message of “Harbour View update” failed.'
    );
    const wordless = await run([{ followUp: { broadcast: 'r1.1' } }], {
      message: FOLLOW_UP_ASK,
      records: finder([SENT]),
      unreached: vi.fn(async () => ({ ...missed, message: null })),
    });
    expect(wordless.result.title).toBe('What should the message say?');
    expect(wordless.result.followUp).toBeUndefined();
  });

  it('[CPL-044] tells the model how to ask for it and that the app decides who is left out', () => {
    const prompt = buildLiveSystemPrompt({
      pathname: '/dashboard',
      languageName: 'English',
      now: new Date(),
    });
    expect(prompt).toContain('"followUp"');
    expect(prompt).toContain('leave nobody out');
    expect(prompt).toContain('Do not add a classification filter');
    expect(prompt).toContain(
      'The project that picks the people is often a different one'
    );
  });
});
