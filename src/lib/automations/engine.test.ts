import { describe, it, expect, beforeEach, vi } from 'vitest';

// Shared mock state for the service-role client. Lives in a hoisted block
// so the vi.mock factory below can close over it.
const h = vi.hoisted(() => ({
  state: {
    owned: null as { id: string } | null,
    automations: [] as Record<string, unknown>[],
    steps: [] as Record<string, unknown>[],
    messages: [] as Record<string, unknown>[],
    profiles: {} as Record<string, { account_id: string; team_id: null }>,
    fromCalls: [] as string[],
    archived: false,
    updateCalls: [] as {
      table: string;
      filters: [string, string, unknown][];
    }[],
    supersededLogs: [] as (string | null)[],
    rpcCalls: [] as { fn: string; args: Record<string, unknown> }[],
    inserts: [] as { table: string; payload: unknown }[],
    logUpdates: [] as {
      filters: [string, string, unknown][];
      payload: unknown;
    }[],
  },
}));

vi.mock('@/lib/supabase/admin', () => {
  const { state } = h;

  function resolve(ops: {
    table: string;
    type: string;
    payload?: unknown;
    filters: [string, string, unknown][];
  }) {
    const { table, type } = ops;
    if (type === 'insert') state.inserts.push({ table, payload: ops.payload });
    if (table === 'contacts') {
      if (type === 'update') {
        state.updateCalls.push({ table, filters: ops.filters });
        return { data: null, error: null };
      }
      // ownership guard / condition read
      return { data: state.owned, error: null };
    }
    if (table === 'accounts')
      return {
        data: { status: state.archived ? 'archived' : 'active' },
        error: null,
      };
    if (table === 'automations')
      return { data: state.automations, error: null };
    if (table === 'automation_logs') {
      if (type === 'insert') return { data: { id: 'log1' }, error: null };
      if (type === 'update') {
        state.logUpdates.push({ filters: ops.filters, payload: ops.payload });
        return { data: null, error: null };
      }
      return { data: { steps_executed: [], status: 'success' }, error: null };
    }
    if (table === 'messages') return { data: state.messages, error: null };
    if (table === 'profiles') {
      const userId = ops.filters.find(([, k]) => k === 'user_id')?.[2];
      return { data: state.profiles[String(userId)] ?? null, error: null };
    }
    if (table === 'conversations' && type === 'update') {
      state.updateCalls.push({ table, filters: ops.filters });
      return { data: null, error: null };
    }
    if (table === 'automation_steps') return { data: state.steps, error: null };
    if (table === 'automation_pending_executions' && type === 'update') {
      state.updateCalls.push({ table, filters: ops.filters });
      const id = ops.filters.find(([, k]) => k === 'id')?.[2];
      return { data: id ? { id } : null, error: null };
    }
    return { data: null, error: null };
  }

  function builder(table: string) {
    const ops = {
      table,
      type: 'select',
      payload: undefined as unknown,
      filters: [] as [string, string, unknown][],
    };
    const b: Record<string, unknown> = {
      select: () => b,
      insert: (p: unknown) => ((ops.type = 'insert'), (ops.payload = p), b),
      update: (p: unknown) => ((ops.type = 'update'), (ops.payload = p), b),
      delete: () => ((ops.type = 'delete'), b),
      upsert: (p: unknown) => ((ops.type = 'upsert'), (ops.payload = p), b),
      eq: (k: string, v: unknown) => (ops.filters.push(['eq', k, v]), b),
      gte: () => b,
      is: () => b,
      order: () => b,
      limit: () => b,
      single: () => Promise.resolve(resolve(ops)),
      maybeSingle: () => Promise.resolve(resolve(ops)),
      then: (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) =>
        Promise.resolve(resolve(ops)).then(onF, onR),
    };
    return b;
  }

  return {
    supabaseAdmin: () => ({
      from: (t: string) => {
        state.fromCalls.push(t);
        return builder(t);
      },
      rpc: (fn: string, args: Record<string, unknown>) => {
        state.rpcCalls.push({ fn, args });
        const data =
          fn === 'park_automation_wait'
            ? state.supersededLogs.map((id) => ({ superseded_log_id: id }))
            : null;
        return Promise.resolve({ data, error: null });
      },
    }),
  };
});

vi.mock('./meta-send', () => ({
  engineSendText: vi.fn(async () => ({ whatsapp_message_id: 'm1' })),
  engineSendTemplate: vi.fn(async () => ({ whatsapp_message_id: 'm1' })),
}));

import { engineSendText } from './meta-send';
import { AUTOMATION_TEMPLATES } from './templates';
import { resumePendingExecution, runAutomationsForTrigger } from './engine';

const ACCOUNT = 'acct-1';

beforeEach(() => {
  h.state.owned = null;
  h.state.automations = [];
  h.state.steps = [];
  h.state.messages = [];
  h.state.profiles = {};
  vi.mocked(engineSendText).mockClear();
  h.state.fromCalls = [];
  h.state.updateCalls = [];
  h.state.supersededLogs = [];
  h.state.rpcCalls = [];
  h.state.inserts = [];
  h.state.logUpdates = [];
});

describe('runAutomationsForTrigger — tenant isolation', () => {
  it('refuses to dispatch when the contact is not in the account (GHSA-63cv-2c49-m5v3)', async () => {
    // Ownership lookup returns nothing — the contact belongs to another tenant.
    h.state.owned = null;
    // If the guard failed, this automation would run an update_contact_field step.
    h.state.automations = [automationWithUpdateStep()];
    h.state.steps = [updateStep()];

    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: 'new_message_received',
      contactId: 'victim-contact-uuid',
      context: { message_text: 'manual trigger' },
    });

    // Bailed at the guard: never fetched automations, never wrote a contact.
    expect(h.state.fromCalls).toContain('contacts');
    expect(h.state.fromCalls).not.toContain('automations');
    expect(h.state.updateCalls).toHaveLength(0);
  });

  it('[SAF-006] runs nothing for an archived workspace', async () => {
    h.state.owned = { id: 'c1' };
    h.state.automations = [automationWithUpdateStep()];
    h.state.steps = [updateStep()];
    h.state.archived = true;
    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: 'new_message_received',
      contactId: 'c1',
      context: {},
    });
    h.state.archived = false;

    expect(h.state.fromCalls).toEqual(['accounts']);
    expect(h.state.updateCalls).toHaveLength(0);
  });

  it('proceeds past the guard when the contact belongs to the account', async () => {
    h.state.owned = { id: 'c1' };
    h.state.automations = []; // no matching automations; just prove we got past the guard

    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: 'new_message_received',
      contactId: 'c1',
      context: {},
    });

    expect(h.state.fromCalls).toContain('automations');
  });

  it("scopes the update_contact_field write to the automation's account", async () => {
    h.state.owned = { id: 'c1' };
    h.state.automations = [automationWithUpdateStep()];
    h.state.steps = [updateStep()];

    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: 'new_message_received',
      contactId: 'c1',
      context: {},
    });

    expect(h.state.updateCalls).toHaveLength(1);
    const filters = h.state.updateCalls[0].filters;
    expect(filters).toContainEqual(['eq', 'id', 'c1']);
    expect(filters).toContainEqual(['eq', 'account_id', ACCOUNT]);
  });
});

describe('resumePendingExecution — claim ownership', () => {
  it('[INB-017] settles the pending row only under the claim token it was resumed with', async () => {
    h.state.automations = null as unknown as Record<string, unknown>[];

    await resumePendingExecution({
      id: 'p1',
      automation_id: 'a1',
      account_id: ACCOUNT,
      user_id: 'u1',
      contact_id: 'c1',
      log_id: null,
      parent_step_id: null,
      branch: null,
      next_step_position: 1,
      context: {},
      claim_token: 'token-1',
    });

    const pending = h.state.updateCalls.filter(
      (c) => c.table === 'automation_pending_executions'
    );
    expect(pending).toHaveLength(1);
    expect(pending[0].filters).toContainEqual(['eq', 'id', 'p1']);
    expect(pending[0].filters).toContainEqual(['eq', 'claim_token', 'token-1']);
  });
});

describe('wait steps — one parked run per contact', () => {
  it('[INB-020] a contact reaching a wait again supersedes the run already parked there', async () => {
    h.state.owned = { id: 'c1' };
    h.state.automations = [automationWithUpdateStep()];
    h.state.steps = [waitStep()];
    h.state.supersededLogs = ['old-log', null];

    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: 'new_message_received',
      contactId: 'c1',
      context: {},
    });

    const parks = h.state.rpcCalls.filter(
      (c) => c.fn === 'park_automation_wait'
    );
    expect(parks).toHaveLength(1);
    expect(parks[0].args).toMatchObject({
      p_account_id: ACCOUNT,
      p_automation_id: 'a1',
      p_contact_id: 'c1',
      p_parent_step_id: null,
      p_branch: null,
      p_next_step_position: 1,
    });
    expect(
      h.state.logUpdates.filter(
        (u) =>
          u.filters.some(([, k, v]) => k === 'id' && v === 'old-log') &&
          (u.payload as { status?: string }).status === 'failed'
      )
    ).toHaveLength(1);
    expect(
      h.state.inserts.filter((i) => i.table === 'automation_pending_executions')
    ).toHaveLength(0);
  });

  it('parks the first run for a contact without superseding anything', async () => {
    h.state.owned = { id: 'c1' };
    h.state.automations = [automationWithUpdateStep()];
    h.state.steps = [waitStep()];

    await runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: 'new_message_received',
      contactId: 'c1',
      context: {},
    });

    expect(
      h.state.rpcCalls.filter((c) => c.fn === 'park_automation_wait')
    ).toHaveLength(1);
    expect(
      h.state.logUpdates.filter((u) =>
        String(
          (u.payload as { error_message?: string }).error_message ?? ''
        ).startsWith('Superseded')
      )
    ).toHaveLength(0);
  });
});

function waitStep() {
  return {
    id: 'w1',
    automation_id: 'a1',
    step_type: 'wait',
    position: 0,
    parent_step_id: null,
    step_config: { amount: 1, unit: 'days' },
  };
}

function automationWithUpdateStep() {
  return {
    id: 'a1',
    account_id: ACCOUNT,
    user_id: 'u1',
    trigger_type: 'new_message_received',
    trigger_config: {},
    is_active: true,
  };
}

function updateStep() {
  return {
    id: 's1',
    automation_id: 'a1',
    step_type: 'update_contact_field',
    position: 0,
    parent_step_id: null,
    step_config: { field: 'company', value: 'pwned-by-automation' },
  };
}

describe('[INB-069] send_message skip_if_waiting', () => {
  const reminder = AUTOMATION_TEMPLATES.follow_up_reminder.steps[1];
  const resume = () =>
    resumePendingExecution({
      id: 'p1',
      automation_id: 'a1',
      user_id: 'u1',
      account_id: ACCOUNT,
      contact_id: 'c1',
      log_id: 'log1',
      parent_step_id: null,
      branch: null,
      next_step_position: 1,
      context: { conversation_id: 'conv-1' },
    });

  beforeEach(() => {
    h.state.automations = {
      id: 'a1',
      account_id: ACCOUNT,
      user_id: 'u1',
    } as never;
    h.state.steps = [
      {
        id: 's1',
        position: 1,
        step_type: reminder.step_type,
        step_config: reminder.step_config,
      },
    ];
  });

  it('sends no reminder over a message the contact is waiting on', async () => {
    h.state.messages = [
      { sender_type: 'bot', status: 'failed' },
      { sender_type: 'customer', status: 'delivered' },
      { sender_type: 'agent', status: 'read' },
    ];
    await resume();
    expect(engineSendText).not.toHaveBeenCalled();
  });

  it('sends it when the team wrote last, or the step never asked to skip', async () => {
    h.state.messages = [{ sender_type: 'agent', status: 'read' }];
    await resume();
    expect(engineSendText).toHaveBeenCalledTimes(1);

    h.state.messages = [{ sender_type: 'customer', status: null }];
    h.state.steps[0].step_config = { text: 'We are closed today.' };
    await resume();
    expect(engineSendText).toHaveBeenCalledTimes(2);
  });
});

describe('[ACC-030] assign_conversation to a specific agent', () => {
  beforeEach(() => {
    h.state.owned = { id: 'c1' };
    h.state.automations = [automationWithUpdateStep()];
    h.state.steps = [
      {
        id: 's1',
        automation_id: 'a1',
        step_type: 'assign_conversation',
        position: 0,
        parent_step_id: null,
        step_config: { mode: 'specific', agent_id: 'agent-1' },
      },
    ];
  });

  const run = () =>
    runAutomationsForTrigger({
      accountId: ACCOUNT,
      triggerType: 'new_message_received',
      contactId: 'c1',
      context: {},
    });
  const assignments = () =>
    h.state.updateCalls.filter((c) => c.table === 'conversations');

  it('assigns the conversation to a member of the workspace', async () => {
    h.state.profiles = { 'agent-1': { account_id: ACCOUNT, team_id: null } };
    await run();
    expect(assignments()).toHaveLength(1);
  });

  it.each([
    ['moved to another workspace', { account_id: 'acct-2', team_id: null }],
    ['deleted their login', undefined],
  ])('leaves it alone when the agent %s', async (_reason, profile) => {
    h.state.profiles = profile ? { 'agent-1': profile } : {};
    await run();
    expect(h.state.fromCalls).toContain('profiles');
    expect(assignments()).toHaveLength(0);
  });
});
