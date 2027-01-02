import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: vi.fn(async () => ({ success: true })),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: vi.fn() }));
vi.mock('@/lib/notifications/create', () => ({
  createNotification: vi.fn(async () => undefined),
}));
vi.mock('@/lib/ai/lead-question', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/lead-question')>()),
  questionSubjectProperties: vi.fn(async () => []),
}));
vi.mock('@/lib/ai/stuck-thread', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/stuck-thread')>()),
  rescueStuckThread: vi.fn(),
}));

import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { createNotification } from '@/lib/notifications/create';
import { rescueStuckThread } from '@/lib/ai/stuck-thread';
import { questionSubjectProperties } from '@/lib/ai/lead-question';
import type { InboundChainContext } from './context';
import { stuckThreadRescue } from './steps/stuck-thread-rescue';

const NO_VISITS =
  'You have no upcoming property visits or meetings scheduled with us.';

let enabled = true;
let claimWins = true;
let agentReplied = false;
let flowActive = false;
let sessionTable: string | null = null;
let agentLookupFails = false;
let appointmentsFail = false;
let appointmentRows: Record<string, unknown>[] = [];
let contactState: Record<string, boolean> | null = {};
let messageRows: Record<string, unknown>[] = [];
const filters: Record<string, [string, unknown][]> = {};
const orFilters: Record<string, string[]> = {};
const updates: { table: string; row: Record<string, unknown> }[] = [];

function fakeAdmin() {
  return {
    from: vi.fn((table: string) => {
      let updating: Record<string, unknown> | null = null;
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'is', 'neq', 'gte', 'order']) {
        chain[method] = vi.fn(() => chain);
      }
      chain.or = vi.fn((filter: string) => {
        (orFilters[table] ??= []).push(filter);
        return chain;
      });
      chain.update = vi.fn((row: Record<string, unknown>) => {
        updating = row;
        updates.push({ table, row });
        return chain;
      });
      chain.maybeSingle = vi.fn(async () => ({
        data:
          table === 'contacts'
            ? contactState
            : { rescue_stuck_threads: enabled },
        error: null,
      }));
      let agentQuery = false;
      chain.eq = vi.fn((column: string, value: unknown) => {
        (filters[table] ??= []).push([column, value]);
        if (column === 'sender_type' && value === 'agent') agentQuery = true;
        return chain;
      });
      chain.limit = vi.fn(async () => ({
        error:
          (table === 'messages' && agentQuery && agentLookupFails) ||
          (table === 'appointments' && appointmentsFail)
            ? { message: 'timeout' }
            : null,
        data:
          table === 'messages'
            ? agentQuery
              ? agentReplied
                ? [{ id: 'm-agent' }]
                : []
              : messageRows
            : (table === 'flow_runs' && flowActive) || table === sessionTable
              ? [{ id: 'run-1' }]
              : table === 'appointments'
                ? appointmentRows
                : [],
      }));
      (chain as { then: unknown }).then = (
        resolve: (v: { data: unknown; error: null }) => void
      ) =>
        resolve({
          data:
            updating && 'stuck_rescue_at' in updating && !claimWins
              ? []
              : [{ id: 'conv-1' }],
          error: null,
        });
      return chain;
    }),
  };
}

function ctx(
  text: string,
  overrides: Partial<InboundChainContext> = {}
): InboundChainContext {
  return {
    accountId: 'acc-1',
    configOwnerUserId: 'u-1',
    assignedAgentUserId: 'agent-1',
    senderPhone: '919900000001',
    message: { id: 'wamid.current', type: 'text' },
    contentText: text,
    ownerCheck: { isOwner: false },
    isControlReply: false,
    isPropertyOwnerSender: false,
    contactRecord: { id: 'c-1', account_id: 'acc-1', name: 'Ravi' },
    conversation: { id: 'conv-1' },
    ...overrides,
  } as unknown as InboundChainContext;
}

function row(sender: string, text: string, minutesAgo: number, id: string) {
  return {
    sender_type: sender,
    content_text: text,
    created_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    message_id: id,
  };
}

const REPEAT = 'I am coming to site visit in another 1hr';

beforeEach(() => {
  enabled = true;
  claimWins = true;
  agentReplied = false;
  flowActive = false;
  sessionTable = null;
  agentLookupFails = false;
  appointmentsFail = false;
  appointmentRows = [];
  contactState = {};
  updates.length = 0;
  for (const key of Object.keys(filters)) delete filters[key];
  for (const key of Object.keys(orFilters)) delete orFilters[key];
  messageRows = [
    row('customer', REPEAT, 0, 'wamid.current'),
    row('bot', NO_VISITS, 4, 'wamid.b1'),
    row('customer', REPEAT, 5, 'wamid.c1'),
  ];
  vi.mocked(supabaseAdmin).mockImplementation(
    () => fakeAdmin() as unknown as ReturnType<typeof supabaseAdmin>
  );
  vi.mocked(sendWhatsAppMessageAndPersist).mockClear();
  vi.mocked(sendWhatsAppMessageAndPersist).mockResolvedValue({
    success: true,
  } as Awaited<ReturnType<typeof sendWhatsAppMessageAndPersist>>);
  vi.mocked(createNotification).mockClear();
  vi.mocked(rescueStuckThread).mockReset();
  vi.mocked(rescueStuckThread).mockResolvedValue({
    status: 'ok',
    verdict: {
      gravity: 'high',
      action: 'handover',
      reply:
        'Understood, you reach the site in an hour. The agent has been alerted.',
      agentNote:
        'Lead arrives at the site in an hour; nobody is booked to meet them.',
    },
  });
});

describe('[INB-056] the stuck-conversation rescue step', () => {
  it('does nothing and asks no model while the setting is off', async () => {
    enabled = false;
    expect(await stuckThreadRescue(ctx(REPEAT))).toBe('continue');
    expect(rescueStuckThread).not.toHaveBeenCalled();
    expect(filters.messages).toBeUndefined();
  });

  it('passes an ordinary message on without a model call', async () => {
    expect(await stuckThreadRescue(ctx('What is the price of the villa'))).toBe(
      'continue'
    );
    expect(rescueStuckThread).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it('answers an urgent repeat, alerts the agent and marks the thread pending', async () => {
    expect(await stuckThreadRescue(ctx(REPEAT))).toBe('handled');
    expect(rescueStuckThread).toHaveBeenCalledWith(
      'acc-1',
      expect.objectContaining({
        currentText: REPEAT,
        reasons: ['lead_repeated'],
        history: [
          expect.objectContaining({ sender: 'customer', text: REPEAT }),
          expect.objectContaining({ sender: 'bot', text: NO_VISITS }),
        ],
      })
    );
    expect(sendWhatsAppMessageAndPersist).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'acc-1',
        conversationId: 'conv-1',
        senderType: 'bot',
        text: expect.stringContaining('agent has been alerted'),
      })
    );
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'agent-1',
        title: 'Urgent: Ravi needs you now',
        body: expect.stringContaining('arrives at the site'),
      })
    );
    expect(updates.map((u) => u.row)).toEqual([
      expect.objectContaining({ stuck_rescue_at: expect.any(String) }),
      expect.objectContaining({ status: 'pending' }),
    ]);
  });

  it('scopes every read and write to the account', async () => {
    await stuckThreadRescue(ctx(REPEAT));
    for (const table of [
      'whatsapp_config',
      'messages',
      'conversations',
      'appointments',
      'flow_runs',
    ]) {
      expect(filters[table], table).toContainEqual(['account_id', 'acc-1']);
    }
  });

  it('gives the model a guarded listing by locality, never its street address', async () => {
    vi.mocked(questionSubjectProperties).mockResolvedValueOnce([
      {
        id: 'p-1',
        title: 'Lake View Villa',
        status: 'Available',
        is_published: true,
        location: '14 Temple Street, Whitefield',
        sublocality: 'Whitefield',
        city: 'Bengaluru',
        type: 'Villa',
        location_privacy: null,
      },
    ] as unknown as Awaited<ReturnType<typeof questionSubjectProperties>>);
    await stuckThreadRescue(ctx(REPEAT));
    const contexts =
      vi.mocked(rescueStuckThread).mock.calls[0][1].propertyContexts;
    expect(contexts).toHaveLength(1);
    expect(contexts[0]).toContain('Whitefield');
    expect(contexts[0]).not.toContain('Temple Street');
  });

  it('answers a low-gravity repeat without disturbing the agent', async () => {
    vi.mocked(rescueStuckThread).mockResolvedValue({
      status: 'ok',
      verdict: {
        gravity: 'low',
        action: 'answer',
        reply: 'The villa is priced at ₹1.2 Cr and it is available.',
        agentNote: '',
      },
    });
    expect(await stuckThreadRescue(ctx(REPEAT))).toBe('handled');
    expect(createNotification).not.toHaveBeenCalled();
    expect(updates).toHaveLength(1);
  });

  it('lets only one rescue through inside the cooldown', async () => {
    claimWins = false;
    expect(await stuckThreadRescue(ctx(REPEAT))).toBe('continue');
    expect(rescueStuckThread).not.toHaveBeenCalled();
    expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
  });

  it('stands down when a person replied recently', async () => {
    agentReplied = true;
    expect(await stuckThreadRescue(ctx(REPEAT))).toBe('continue');
    expect(rescueStuckThread).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it('stands down when it cannot tell whether a person replied', async () => {
    agentLookupFails = true;
    expect(await stuckThreadRescue(ctx(REPEAT))).toBe('continue');
    expect(rescueStuckThread).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it.each([
    [
      'a rejection of the listing',
      'I already told you, not interested in this one',
    ],
    ['a first visit request', 'Is anyone there? Can I visit tomorrow at 11am'],
  ])('leaves %s to the handler that records it', async (_label, text) => {
    expect(await stuckThreadRescue(ctx(text))).toBe('continue');
    expect(rescueStuckThread).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it.each(['property_draft_sessions', 'update_sessions'])(
    'leaves a sender with an open %s row to that session',
    async (table) => {
      sessionTable = table;
      expect(await stuckThreadRescue(ctx(REPEAT))).toBe('continue');
      expect(rescueStuckThread).not.toHaveBeenCalled();
      expect(updates).toEqual([]);
      expect(filters[table]).toContainEqual(['account_id', 'acc-1']);
      expect(filters.property_draft_sessions).not.toContainEqual([
        'status',
        'collecting',
      ]);
    }
  );

  it('leaves a lead who is mid-flow to the flow', async () => {
    flowActive = true;
    expect(await stuckThreadRescue(ctx(REPEAT))).toBe('continue');
    expect(rescueStuckThread).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it.each(['is_dead', 'is_archived', 'chain_only', 'do_not_contact'])(
    'spends nothing on a contact marked %s, whom the bot may not message',
    async (flag) => {
      contactState = { [flag]: true };
      expect(await stuckThreadRescue(ctx(REPEAT))).toBe('continue');
      expect(rescueStuckThread).not.toHaveBeenCalled();
      expect(updates).toEqual([]);
      expect(filters.contacts).toContainEqual(['account_id', 'acc-1']);
    }
  );

  it('still alerts the agent when the reply is refused at send time', async () => {
    vi.mocked(sendWhatsAppMessageAndPersist).mockRejectedValueOnce(
      new Error('refused')
    );
    expect(await stuckThreadRescue(ctx(REPEAT))).toBe('continue');
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Urgent: Ravi needs you now' })
    );
    expect(updates.map((u) => u.row)).toContainEqual(
      expect.objectContaining({ status: 'pending' })
    );
  });

  it('reports the stuck thread when its listing facts cannot be read after the claim', async () => {
    vi.mocked(questionSubjectProperties).mockRejectedValueOnce(
      new Error('timeout')
    );
    expect(await stuckThreadRescue(ctx(REPEAT))).toBe('continue');
    expect(rescueStuckThread).not.toHaveBeenCalled();
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Conversation stuck: Ravi' })
    );
  });

  it('does not tell the model there are no visits when the visits cannot be read', async () => {
    appointmentsFail = true;
    expect(await stuckThreadRescue(ctx(REPEAT))).toBe('continue');
    expect(rescueStuckThread).not.toHaveBeenCalled();
    expect(createNotification).toHaveBeenCalledTimes(1);
  });

  it('reads visits that name the lead as any attendee', async () => {
    await stuckThreadRescue(ctx(REPEAT));
    expect(orFilters.appointments).toEqual([
      'contact_id.eq.c-1,contact_ids.cs.{c-1}',
    ]);
  });

  it.each(['failed', 'no_credits'] as const)(
    'tells the agent and lets the normal chain answer when the rescue ends %s',
    async (status) => {
      vi.mocked(rescueStuckThread).mockResolvedValue({ status });
      expect(await stuckThreadRescue(ctx(REPEAT))).toBe('continue');
      expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
      expect(createNotification).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Conversation stuck: Ravi' })
      );
    }
  );

  it.each([
    ['the account owner', { ownerCheck: { isOwner: true } }],
    ['a property owner', { isPropertyOwnerSender: true }],
    ['a control reply', { isControlReply: true }],
    ['a non-text message', { message: { id: 'm', type: 'image' } }],
  ])('ignores %s', async (_label, overrides) => {
    expect(
      await stuckThreadRescue(
        ctx(REPEAT, overrides as unknown as Partial<InboundChainContext>)
      )
    ).toBe('continue');
    expect(filters.whatsapp_config).toBeUndefined();
  });
});

it.each([
  ['acc-1', 'Site visit on .* at Sample Villa'],
  ['acc-2', 'Site visit on [^V]* IST"'],
])(
  '[CAL-029] with a property of workspace %s, tells the model "%s"',
  async (owner, expected) => {
    appointmentRows = [
      {
        account_id: 'acc-1',
        title: 'Site visit',
        start_time: new Date().toISOString(),
        property: { account_id: owner, title: 'Sample Villa' },
      },
    ];
    await stuckThreadRescue(ctx(REPEAT));
    const [, brief] = vi.mocked(rescueStuckThread).mock.calls[0];
    expect(JSON.stringify(brief.appointments)).toMatch(new RegExp(expected));
  }
);
