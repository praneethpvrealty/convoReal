import { beforeEach, describe, expect, it, vi } from 'vitest';

let agentProfile: { account_id: string; team_id: null } | null = null;
let conversationUpdates: Record<string, unknown>[] = [];

const db = {
  rpc: () => Promise.resolve({ error: null }),
  from(table: string) {
    let op = 'select';
    let payload: Record<string, unknown> = {};
    const filters: Record<string, unknown> = {};
    const builder: Record<string, unknown> = {};

    const rows = () => {
      if (table === 'flows') {
        return [
          {
            id: 'flow-1',
            account_id: 'acct-1',
            user_id: 'owner-1',
            status: 'active',
            trigger_type: 'keyword',
            trigger_config: { keywords: ['agent'] },
            entry_node_id: 'handoff',
            created_at: '2026-01-01T00:00:00Z',
          },
        ];
      }
      if (table === 'flow_nodes') {
        return [
          {
            id: 'node-1',
            flow_id: 'flow-1',
            node_key: 'handoff',
            node_type: 'handoff',
            config: { assign_to: 'agent-1' },
          },
        ];
      }
      return [];
    };
    const row = () => {
      if (table === 'flow_runs' && op === 'insert') {
        return { id: 'run-1', vars: {}, ...payload };
      }
      if (table === 'profiles' && filters.user_id === 'agent-1') {
        return agentProfile;
      }
      if (table === 'conversations') return { assigned_agent_id: 'agent-2' };
      return null;
    };
    const write = (name: string) => (value: Record<string, unknown>) => {
      op = name;
      payload = value;
      if (table === 'conversations' && name === 'update') {
        conversationUpdates.push(value);
      }
      return builder;
    };

    for (const name of ['select', 'is', 'not', 'in', 'order', 'limit']) {
      builder[name] = () => builder;
    }
    Object.assign(builder, {
      insert: write('insert'),
      update: write('update'),
      eq: (column: string, value: unknown) => {
        filters[column] = value;
        return builder;
      },
      maybeSingle: () => Promise.resolve({ data: row(), error: null }),
      single: () => Promise.resolve({ data: row(), error: null }),
      then: (resolve: (v: { data: unknown; error: null }) => unknown) =>
        resolve({ data: rows(), error: null }),
    });
    return builder;
  },
};

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => db }));
vi.mock('./engine-send', () => ({}));
vi.mock('@/lib/notifications/create', () => ({
  createNotification: vi.fn(async () => ({})),
}));

const { createNotification } = await import('@/lib/notifications/create');
const { dispatchInboundToFlows } = await import('./engine');

async function handOff() {
  await dispatchInboundToFlows({
    accountId: 'acct-1',
    userId: 'owner-1',
    contactId: 'contact-1',
    conversationId: 'conv-1',
    allowEntry: true,
    repliesRatherThanOpens: false,
    message: { kind: 'text', text: 'agent', meta_message_id: 'wamid.1' },
    isFirstInboundMessage: false,
  });
  expect(conversationUpdates).toHaveLength(1);
  return {
    update: conversationUpdates[0],
    notified: vi
      .mocked(createNotification)
      .mock.calls.map(([input]) => input.userId),
  };
}

beforeEach(() => {
  conversationUpdates = [];
  vi.mocked(createNotification).mockClear();
});

describe('[ACC-030] a flow handoff that names an agent', () => {
  it('gives the conversation to a member of the workspace', async () => {
    agentProfile = { account_id: 'acct-1', team_id: null };
    const { update, notified } = await handOff();
    expect(update).toMatchObject({
      status: 'pending',
      assigned_agent_id: 'agent-1',
    });
    expect(notified).toEqual(['agent-1']);
  });

  it.each([
    ['moved to another workspace', { account_id: 'acct-2', team_id: null }],
    ['deleted their login', null],
  ])(
    'goes to the current assignee when the agent %s',
    async (_reason, profile) => {
      agentProfile = profile;
      const { update, notified } = await handOff();
      expect(update).toMatchObject({ status: 'pending' });
      expect(update).not.toHaveProperty('assigned_agent_id');
      expect(notified).toEqual(['agent-2']);
    }
  );
});
