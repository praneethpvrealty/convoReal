import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  db: null as unknown,
  texts: [] as string[],
  shared: [] as string[][],
}));

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => h.db }));
vi.mock('./meta-send', () => ({
  engineSendInteractiveButtons: vi.fn(),
  engineSendInteractiveList: vi.fn(),
  engineSendMedia: vi.fn(),
  engineSendText: async (args: { text: string }) => {
    h.texts.push(args.text);
    return { whatsapp_message_id: 'wamid-1' };
  },
}));
vi.mock('@/lib/whatsapp/share-property-send', () => ({
  logListingsSent: async (
    _db: unknown,
    _accountId: string,
    _userId: string,
    _contactId: string,
    ids: string[]
  ) => {
    h.shared.push(ids);
  },
}));

import { dispatchInboundToFlows, EXPLORE_NEXT_BUDGET_REPLY_ID } from './engine';

const found = [
  { id: 'p-1', title: 'Lotus Court Villa', price: 9_000_000 },
  { id: 'p-2', title: 'Maple Row House', price: 9_500_000 },
];

async function explore(hidden: string[]) {
  h.texts = [];
  h.shared = [];
  const tables: Record<string, Row[]> = {
    flow_runs: [
      {
        id: 'run-1',
        flow_id: 'flow-1',
        account_id: 'acc-1',
        user_id: 'user-1',
        contact_id: 'c-1',
        conversation_id: 'conv-1',
        status: 'active',
        current_node_key: 'menu',
        started_at: '2026-12-30T05:00:00.000Z',
        vars: { __next_budget_listings: found },
      },
    ],
    flow_nodes: [
      {
        id: 'n-1',
        flow_id: 'flow-1',
        node_key: 'menu',
        node_type: 'send_buttons',
        config: { text: 'Pick one', buttons: [] },
      },
    ],
    properties: found.map((listing) => ({
      ...listing,
      account_id: 'acc-1',
      moderation_hold_at: hidden.includes(listing.id)
        ? '2026-12-30T06:00:00.000Z'
        : null,
    })),
  };
  h.db = memorySupabase(tables);
  const result = await dispatchInboundToFlows({
    accountId: 'acc-1',
    userId: 'user-1',
    contactId: 'c-1',
    conversationId: 'conv-1',
    isFirstInboundMessage: false,
    message: {
      kind: 'interactive_reply',
      reply_id: EXPLORE_NEXT_BUDGET_REPLY_ID,
      reply_title: 'Explore',
      meta_message_id: 'wamid-in',
    },
  });
  return { result, tables };
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('[SAF-005] next-budget options found before a listing was hidden', () => {
  it('sends them all while none is hidden', async () => {
    await explore([]);
    expect(h.texts).toHaveLength(1);
    expect(h.texts[0]).toContain('Lotus Court Villa');
    expect(h.texts[0]).toContain('Maple Row House');
    expect(h.shared).toEqual([['p-1', 'p-2']]);
  });

  it('leaves out the hidden one and numbers the rest from one', async () => {
    await explore(['p-1']);
    expect(h.texts[0]).toContain('*1. Maple Row House*');
    expect(h.texts[0]).not.toContain('Lotus Court');
    expect(h.shared).toEqual([['p-2']]);
  });

  it('says there is nothing to show when every one is hidden', async () => {
    const { result } = await explore(['p-1', 'p-2']);
    expect(h.texts).toEqual([
      'We have no options to show you in the next budget range right now.',
    ]);
    expect(h.shared).toEqual([]);
    expect(result).toMatchObject({ consumed: true });
  });
});
