import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Filter = [string, string, unknown];
interface Call {
  table: string;
  op: 'select' | 'update';
  payload?: Record<string, unknown>;
  filters: Filter[];
}

const calls: Call[] = [];
let respond: (call: Call) => { data: unknown; error: unknown } = () => ({
  data: null,
  error: null,
});
const chain = vi.fn();
const offer = vi.fn();
const quiet = vi.fn();
const notify = vi.fn();

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from(table: string) {
      const call: Call = { table, op: 'select', filters: [] };
      calls.push(call);
      const finish = () => Promise.resolve(respond(call));
      const builder: Record<string, unknown> = {};
      const add =
        (kind: string) =>
        (column: string, value?: unknown): unknown => {
          call.filters.push([kind, column, value]);
          return builder;
        };
      Object.assign(builder, {
        select: () => builder,
        update: (payload: Record<string, unknown>) => {
          call.op = 'update';
          call.payload = payload;
          return builder;
        },
        eq: add('eq'),
        neq: add('neq'),
        is: add('is'),
        gt: add('gt'),
        gte: add('gte'),
        in: add('in'),
        contains: add('contains'),
        lte: add('lte'),
        order: () => builder,
        limit: () => builder,
        maybeSingle: finish,
        then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
          finish().then(ok, bad),
      });
      return builder;
    },
  }),
}));

vi.mock('@/lib/ai/chatbot-engine', () => ({
  checkIsAccountOwner: async () => ({ isOwner: false }),
}));
vi.mock('@/lib/journey/client-response', () => ({
  offerFollowUpCall: (...args: unknown[]) => offer(...args),
}));
vi.mock('@/lib/notifications/create', () => ({
  createNotification: (args: unknown) => notify(args),
}));
vi.mock('@/lib/notifications/quiet-hours', () => ({
  resolveQuietPeriod: () => quiet(),
}));
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: () => 'token',
}));
vi.mock('@/lib/whatsapp/inbound/chain/run', () => ({
  handleInboundChain: (...args: unknown[]) => chain(...args),
}));
vi.mock('@/lib/whatsapp/webhook-handler', () => ({
  qualifyDeferredLine: async () => undefined,
}));
vi.mock('@/lib/whatsapp/serialized-inbound', () => ({
  runSerializedInbound: async (args: {
    payload: unknown;
    handle: (p: unknown, i: { waited: boolean }) => Promise<void>;
  }) => args.handle(args.payload, { waited: false }),
}));

import {
  HELD_REPLAY_MAX_MESSAGES,
  heldCustomerMessages,
  pauseStartedAt,
  replayHeldInbound,
  resumeExpiredBotPauses,
  type HeldThreadRow,
} from './held-replay';

const NOW = new Date('2026-12-17T08:14:00.000Z');
const agentReplyAt = '2026-12-17T04:14:00.000Z';

function line(
  sender: string,
  at: string,
  text = 'Map location?',
  id = `wamid.${at}`
): HeldThreadRow {
  return {
    sender_type: sender,
    content_type: 'text',
    content_text: text,
    created_at: at,
    message_id: id,
  };
}

beforeEach(() => {
  calls.length = 0;
  chain.mockReset();
  offer.mockReset();
  quiet.mockReset();
  notify.mockReset();
  quiet.mockResolvedValue({ isQuiet: false });
  offer.mockResolvedValue(true);
  respond = () => ({ data: null, error: null });
});
afterEach(() => vi.clearAllMocks());

describe('[INB-063] the bot answers what it held back while paused', () => {
  it('dates an agent-reply pause from the reply that set it', () => {
    expect(
      pauseStartedAt({ bot_paused_until: '2026-12-17T08:14:00.000Z' })
    ).toEqual(new Date(agentReplyAt));
    expect(
      pauseStartedAt({
        bot_paused_at: '2026-12-17T02:00:00.000Z',
        bot_paused_until: '2026-12-17T08:14:00.000Z',
      })
    ).toEqual(new Date('2026-12-17T02:00:00.000Z'));
    expect(pauseStartedAt({})).toBeNull();
  });

  it('holds only the customer lines after the last answer', () => {
    const held = heldCustomerMessages(
      [
        line('agent', agentReplyAt, 'About 650 sqft.'),
        line('customer', '2026-12-17T04:34:00.000Z'),
      ],
      new Date(agentReplyAt),
      NOW
    );
    expect(held.map((row) => row.content_text)).toEqual(['Map location?']);
  });

  it('holds nothing once an agent has answered', () => {
    expect(
      heldCustomerMessages(
        [
          line('customer', '2026-12-17T04:34:00.000Z'),
          line('agent', '2026-12-17T05:00:00.000Z', 'Sent the pin'),
        ],
        new Date(agentReplyAt),
        NOW
      )
    ).toEqual([]);
  });

  it('skips lines from before the pause, media and lines past the reply window', () => {
    const media = {
      ...line('customer', '2026-12-17T05:00:00.000Z'),
      content_type: 'image',
    };
    expect(
      heldCustomerMessages(
        [line('customer', '2026-12-17T03:47:00.000Z', 'Uds*'), media],
        new Date(agentReplyAt),
        NOW
      )
    ).toEqual([]);
    expect(
      heldCustomerMessages(
        [line('customer', '2026-12-15T05:00:00.000Z')],
        new Date('2026-12-15T04:00:00.000Z'),
        NOW
      )
    ).toEqual([]);
  });

  it('leaves lines after the pause ran out to the live chain', () => {
    const held = heldCustomerMessages(
      [
        line('customer', '2026-12-17T05:00:00.000Z', 'Map location?'),
        line('customer', '2026-12-17T08:16:00.000Z', 'Hello?'),
        line('bot', '2026-12-17T08:16:05.000Z', 'Hi!'),
      ],
      new Date(agentReplyAt),
      new Date('2026-12-17T08:20:00.000Z'),
      HELD_REPLAY_MAX_MESSAGES,
      new Date('2026-12-17T08:14:00.000Z')
    );
    expect(held.map((row) => row.content_text)).toEqual(['Map location?']);
  });

  it('answers only the latest few lines, whatever order the rows arrive in', () => {
    const rows = Array.from({ length: 6 }, (_, i) =>
      line('customer', `2026-12-17T05:0${i}:00.000Z`, `q${i}`)
    ).reverse();
    const held = heldCustomerMessages(rows, new Date(agentReplyAt), NOW);
    expect(held).toHaveLength(HELD_REPLAY_MAX_MESSAGES);
    expect(held.at(-1)?.content_text).toBe('q5');
  });

  it('[RDR-005] runs a held line through the inbound chain as a text message, in quiet hours too', async () => {
    respond = (call) => {
      if (call.table === 'conversations')
        return {
          data: {
            id: 'conv-1',
            account_id: 'acc-1',
            contact_id: 'contact-1',
            status: 'open',
            bot_paused_at: null,
            bot_paused_until: null,
          },
          error: null,
        };
      if (call.table === 'messages' && call.filters.some((f) => f[0] === 'in'))
        return {
          data: [{ id: 'msg-card', message_id: 'wamid.card' }],
          error: null,
        };
      if (call.table === 'messages')
        return {
          data: [
            {
              ...line('customer', '2026-12-17T04:34:00.000Z'),
              reply_to_message_id: 'msg-card',
            },
          ],
          error: null,
        };
      if (call.table === 'whatsapp_config')
        return {
          data: {
            user_id: 'owner',
            phone_number_id: 'pn-1',
            access_token: 'enc',
          },
          error: null,
        };
      if (call.table === 'contacts')
        return {
          data: { id: 'contact-1', phone: '919900000000' },
          error: null,
        };
      return { data: null, error: null };
    };
    quiet.mockResolvedValue({ isQuiet: true });
    const replayed = await replayHeldInbound(
      'acc-1',
      'conv-1',
      new Date(agentReplyAt),
      NOW
    );
    expect(replayed).toBe(1);
    expect(quiet).not.toHaveBeenCalled();
    expect(chain).toHaveBeenCalledTimes(1);
    const [payload, info, accountId, token] = chain.mock.calls[0];
    expect(payload.message).toMatchObject({
      id: 'wamid.2026-12-17T04:34:00.000Z',
      type: 'text',
      text: { body: 'Map location?' },
      context: { id: 'wamid.card' },
    });
    expect(payload.contentText).toBe('Map location?');
    expect(payload.replay).toBe(true);
    expect(info).toEqual({ waited: false });
    expect(accountId).toBe('acc-1');
    expect(token).toBe('token');
    for (const call of calls) {
      expect(call.filters).toContainEqual(['eq', 'account_id', 'acc-1']);
    }
  });

  it('stays quiet on a chat still paused or closed', async () => {
    for (const state of [
      { bot_paused_at: '2026-12-17T08:00:00.000Z' },
      { status: 'closed' },
    ]) {
      respond = (call) =>
        call.table === 'conversations'
          ? {
              data: {
                id: 'conv-1',
                contact_id: 'contact-1',
                status: 'open',
                ...state,
              },
              error: null,
            }
          : {
              data: [line('customer', '2026-12-17T04:34:00.000Z')],
              error: null,
            };
      expect(
        await replayHeldInbound('acc-1', 'conv-1', new Date(agentReplyAt), NOW)
      ).toBe(0);
    }
    expect(chain).not.toHaveBeenCalled();
  });

  it('claims an expired pause by clearing it before answering, so a rerun answers nothing', async () => {
    let claimed = false;
    respond = (call) => {
      if (call.table === 'conversations' && call.op === 'update') {
        const won = !claimed;
        claimed = true;
        return { data: won ? [{ id: 'conv-1' }] : [], error: null };
      }
      if (
        call.table === 'conversations' &&
        call.filters.some((f) => f[1] === 'bot_paused_until' && f[0] === 'lte')
      )
        return {
          data: [
            {
              id: 'conv-1',
              account_id: 'acc-1',
              bot_paused_until: '2026-12-17T08:14:00.000Z',
            },
          ],
          error: null,
        };
      return { data: null, error: null };
    };
    const first = await resumeExpiredBotPauses(NOW);
    const second = await resumeExpiredBotPauses(NOW);
    expect(first.resumed).toBe(1);
    expect(second.resumed).toBe(0);
    const claim = calls.find(
      (call) => call.table === 'conversations' && call.op === 'update'
    );
    expect(claim?.payload).toEqual({ bot_paused_until: null });
    expect(claim?.filters).toEqual(
      expect.arrayContaining([
        ['eq', 'bot_paused_until', '2026-12-17T08:14:00.000Z'],
        ['is', 'bot_paused_at', null],
        ['eq', 'account_id', 'acc-1'],
      ])
    );
  });
});

describe('[INB-065] a client who put it off gets a follow-up call offered', () => {
  const thread = [
    line('agent', '2026-12-17T06:45:00.000Z', 'How can we take this forward'),
    line(
      'customer',
      '2026-12-17T07:15:00.000Z',
      'Next week  I will contact you'
    ),
    line('agent', '2026-12-17T07:22:00.000Z', 'Noted Mr Sridhar.'),
  ];
  const world = (
    rows: HeldThreadRow[],
    contact: Record<string, unknown> = {},
    appointments: unknown[] = []
  ) => {
    respond = (call) => {
      const data: Record<string, unknown> = {
        conversations: {
          id: 'conv-1',
          contact_id: 'contact-1',
          status: 'open',
        },
        messages: rows.filter(
          (row) =>
            row.created_at >=
            String(call.filters.find((f) => f[0] === 'gte')?.[2] ?? '')
        ),
        appointments,
        whatsapp_config: {
          user_id: 'owner',
          phone_number_id: 'pn-1',
          access_token: 'enc',
        },
        contacts: {
          id: 'contact-1',
          assigned_agent_id: 'agent-1',
          name: 'Sridhar',
          phone: '919900000000',
          ...contact,
        },
      };
      return { data: data[call.table] ?? null, error: null };
    };
  };
  const resume = () =>
    replayHeldInbound(
      'acc-1',
      'conv-1',
      new Date('2026-12-17T07:22:00.000Z'),
      NOW
    );

  it('reads the line from before the reply that restarted the pause', async () => {
    world(thread);
    expect(await resume()).toBe(0);
    expect(chain).not.toHaveBeenCalled();
    expect(offer).toHaveBeenCalledTimes(1);
    const args = offer.mock.calls[0][0];
    expect(args).toMatchObject({
      accountId: 'acc-1',
      ownerUserId: 'owner',
      agentUserId: 'agent-1',
      contact: { id: 'contact-1', name: 'Sridhar' },
      conversationId: 'conv-1',
    });
    expect((args.due as Date).toISOString().slice(0, 10)).toBe('2026-12-24');
  });

  it('asks nothing once the bot has spoken after the client', async () => {
    world([
      ...thread,
      line('bot', '2026-12-17T07:30:00.000Z', 'Shall I schedule a call?'),
    ]);
    await resume();
    expect(offer).not.toHaveBeenCalled();
  });

  it.each([
    ['do not contact', { do_not_contact: true }],
    ['off automated sending', { is_dead: true }],
    ['waiting on a STOP answer', { stop_asked_at: '2026-12-17T07:00:00.000Z' }],
    [
      'already set for that date',
      { pitch_quiet_until: '2027-01-10T00:00:00Z' },
    ],
  ])('leaves a contact alone who is %s', async (_label, contact) => {
    world(thread, contact);
    await resume();
    expect(offer).not.toHaveBeenCalled();
  });

  it('leaves a client alone who already has an event coming up', async () => {
    world(thread, {}, [{ id: 'visit' }]);
    await resume();
    expect(offer).not.toHaveBeenCalled();
  });

  it('runs an acknowledged request through the bot, outside quiet hours only', async () => {
    const request = [
      line('customer', '2026-12-17T07:15:00.000Z', 'Call me sir'),
      line('agent', '2026-12-17T07:22:00.000Z', 'Ok'),
    ];
    world(request);
    quiet.mockResolvedValue({ isQuiet: true });
    expect(await resume()).toBe(0);
    expect(chain).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'agent-1',
        body: expect.stringContaining('Call me sir'),
      })
    );
    quiet.mockResolvedValue({ isQuiet: false });
    expect(await resume()).toBe(1);
    expect(chain.mock.calls[0][0].contentText).toBe('Call me sir');
    expect(offer).not.toHaveBeenCalled();
  });
});
