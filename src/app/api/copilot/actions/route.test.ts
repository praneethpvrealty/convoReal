import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  getCurrentAccount,
  requireOrgRole,
  rpc,
  checkRateLimit,
  confirmCopilotCommand,
  cancelCopilotCommand,
  editCopilotCommand,
  CommandError,
  flags,
} = vi.hoisted(() => ({
  getCurrentAccount: vi.fn(),
  requireOrgRole: vi.fn(),
  rpc: vi.fn(),
  checkRateLimit: vi.fn(),
  confirmCopilotCommand: vi.fn(),
  cancelCopilotCommand: vi.fn(),
  editCopilotCommand: vi.fn(),
  CommandError: class CommandError extends Error {
    constructor(
      message: string,
      readonly status: number
    ) {
      super(message);
    }
  },
  flags: { commands: true },
}));

vi.mock('@/lib/copilot/command-store', () => ({
  confirmCopilotCommand,
  cancelCopilotCommand,
  editCopilotCommand,
  CommandError,
}));

vi.mock('@/lib/copilot/config', () => ({
  get COPILOT_COMMANDS_ENABLED() {
    return flags.commands;
  },
  COPILOT_LIVE_ENABLED: true,
}));

vi.mock('@/lib/auth/account', () => ({
  ForbiddenError: class ForbiddenError extends Error {},
  getCurrentAccount,
  requireOrgRole,
  toErrorResponse: (error: unknown) =>
    Response.json(
      { error: error instanceof Error ? error.message : 'Forbidden' },
      { status: 403 }
    ),
}));

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit,
  rateLimitResponse: () =>
    Response.json({ error: 'Rate limit exceeded' }, { status: 429 }),
  RATE_LIMITS: {
    adminAction: {},
    copilotAction: { limit: 12, windowMs: 60_000 },
  },
}));

import { GET, PATCH, POST } from './route';

const actionId = '33333333-3333-4333-8333-333333333333';
const entityId = '11111111-1111-4111-8111-111111111111';

function post(overrides: Record<string, unknown> = {}) {
  return POST(
    new Request('http://test/api/copilot/actions', {
      method: 'POST',
      body: JSON.stringify({
        actionId,
        type: 'complete_event',
        entityId,
        platform: 'web',
        ...overrides,
      }),
    })
  );
}

beforeEach(() => {
  rpc.mockReset();
  requireOrgRole.mockReset();
  getCurrentAccount.mockReset();
  getCurrentAccount.mockResolvedValue({ userId: 'user-1' });
  checkRateLimit.mockReset();
  confirmCopilotCommand.mockReset();
  cancelCopilotCommand.mockReset();
  editCopilotCommand.mockReset();
  flags.commands = true;
  requireOrgRole.mockResolvedValue({
    userId: 'user-1',
    accountId: 'account-1',
    isReadOnly: false,
    supabase: { rpc },
  });
  checkRateLimit.mockResolvedValue({ success: true });
});

describe('POST /api/copilot/actions', () => {
  it('executes an authorized event completion with the proposal ID', async () => {
    rpc.mockResolvedValue({
      data: {
        action_id: actionId,
        entity_id: entityId,
        status: 'completed',
        outcome: 'applied',
        replayed: false,
        executed_at: '2026-09-02T09:00:00Z',
      },
      error: null,
    });

    const response = await post({ platform: 'mobile' });

    expect(response.status).toBe(200);
    expect(requireOrgRole).toHaveBeenCalledWith('org_agent');
    expect(rpc).toHaveBeenCalledWith('complete_copilot_appointment', {
      p_appointment_id: entityId,
      p_idempotency_key: actionId,
      p_platform: 'mobile',
    });
    expect(await response.json()).toEqual({
      data: {
        actionId,
        type: 'complete_event',
        entityId,
        status: 'completed',
        outcome: 'applied',
        replayed: false,
        executedAt: '2026-09-02T09:00:00Z',
      },
    });
  });

  it('rejects malformed and unsupported actions before the RPC', async () => {
    const response = await post({ type: 'delete_event' });

    expect(response.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rejects legacy read-only agents before executing the RPC', async () => {
    requireOrgRole.mockResolvedValue({
      userId: 'viewer-1',
      accountId: 'account-1',
      orgRole: 'org_agent',
      isReadOnly: true,
      supabase: { rpc },
    });

    const response = await post();

    expect(response.status).toBe(403);
    expect(checkRateLimit).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('returns the shared rate-limit response', async () => {
    checkRateLimit.mockResolvedValue({ success: false });

    const response = await post();

    expect(response.status).toBe(429);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('does not reveal events outside the caller account', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: 'P0002', message: 'Calendar event not found' },
    });

    const response = await post();

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: 'Calendar event not found',
    });
  });

  it('replays a successful idempotency key without a second logical write', async () => {
    rpc.mockResolvedValue({
      data: {
        action_id: actionId,
        entity_id: entityId,
        status: 'completed',
        outcome: 'applied',
        replayed: true,
        executed_at: '2026-09-02T09:00:00Z',
      },
      error: null,
    });

    const response = await post();
    const payload = await response.json();

    expect(payload.data.replayed).toBe(true);
  });

  it('rejects a mismatched database result', async () => {
    rpc.mockResolvedValue({
      data: {
        action_id: actionId,
        entity_id: '55555555-5555-4555-8555-555555555555',
        status: 'completed',
        outcome: 'applied',
        replayed: false,
        executed_at: '2026-09-02T09:00:00Z',
      },
      error: null,
    });

    const response = await post();

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Could not verify the calendar update',
    });
  });
});

describe('POST /api/copilot/actions for Helper commands', () => {
  const command = { type: 'create_event', decision: 'confirm' };
  const saved = {
    actionId,
    type: 'create_event',
    entityId,
    status: 'created',
    outcome: 'applied',
    replayed: false,
    executedAt: '2026-12-18T09:00:00Z',
    navigateTo: '/calendar',
  };

  it('[CPL-009] saves a confirmed card from its stored proposal only', async () => {
    confirmCopilotCommand.mockResolvedValue(saved);

    const response = await post({
      ...command,
      platform: 'mobile',
      payload: { title: 'Injected' },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: saved });
    expect(confirmCopilotCommand).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', accountId: 'account-1' }),
      {
        actionId,
        type: 'create_event',
        platform: 'mobile',
        decision: 'confirm',
      }
    );
    expect(rpc).not.toHaveBeenCalled();
  });

  it('[CPL-009] cancels a card without saving anything', async () => {
    cancelCopilotCommand.mockResolvedValue({
      actionId,
      type: 'create_task',
      status: 'cancelled',
    });

    const response = await post({ type: 'create_task', decision: 'cancel' });

    expect(response.status).toBe(200);
    expect(confirmCopilotCommand).not.toHaveBeenCalled();
  });

  it('[CPL-009] rejects a card with no decision or a malformed id', async () => {
    expect((await post({ type: 'create_event' })).status).toBe(400);
    expect((await post({ ...command, actionId: 'nope' })).status).toBe(400);
    expect(confirmCopilotCommand).not.toHaveBeenCalled();
  });

  it('[CPL-009] refuses read-only members before reaching the store', async () => {
    requireOrgRole.mockResolvedValue({
      userId: 'viewer-1',
      accountId: 'account-1',
      isReadOnly: true,
      supabase: { rpc },
    });

    expect((await post(command)).status).toBe(403);
    expect(confirmCopilotCommand).not.toHaveBeenCalled();
  });

  it('[CPL-011] passes on the store refusal with its status', async () => {
    confirmCopilotCommand.mockRejectedValue(
      new CommandError('This card has expired. Ask again.', 410)
    );

    const response = await post(command);

    expect(response.status).toBe(410);
    expect(await response.json()).toEqual({
      error: 'This card has expired. Ask again.',
    });
  });

  it('[CPL-011] refuses every command while the switch is off', async () => {
    flags.commands = false;

    expect((await post(command)).status).toBe(503);
    expect(confirmCopilotCommand).not.toHaveBeenCalled();
  });
});

describe('GET /api/copilot/actions', () => {
  it('[CPL-017] tells a signed-in client whether commands are on', async () => {
    expect(await (await GET()).json()).toEqual({
      data: { commandsEnabled: true, liveEnabled: true },
    });

    flags.commands = false;
    expect(await (await GET()).json()).toEqual({
      data: { commandsEnabled: false, liveEnabled: true },
    });
  });

  it('[CPL-017] refuses a caller without an account', async () => {
    getCurrentAccount.mockRejectedValue(new Error('Unauthorized'));

    expect((await GET()).status).toBe(403);
  });
});

describe('PATCH /api/copilot/actions', () => {
  const patch = (body: Record<string, unknown> = {}) =>
    PATCH(
      new Request('http://test/api/copilot/actions', {
        method: 'PATCH',
        body: JSON.stringify({
          actionId,
          type: 'create_event',
          platform: 'mobile',
          changes: { time: '17:00' },
          ...body,
        }),
      })
    );

  it('[CPL-057] returns the changed card', async () => {
    editCopilotCommand.mockResolvedValue({ id: actionId });
    const response = await patch();
    expect(await response.json()).toEqual({ data: { id: actionId } });
    expect(editCopilotCommand).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1' }),
      {
        actionId,
        type: 'create_event',
        platform: 'mobile',
        changes: { time: '17:00' },
      }
    );
  });

  it.each([
    { changes: {} },
    { changes: { time: '25:00' } },
    { changes: { date: '2026-02-30' } },
    { changes: { title: '  ' } },
    { changes: { contactId: 'nope' } },
    { type: 'update_contact' },
  ])('[CPL-057] refuses %j', async (body) => {
    expect((await patch(body)).status).toBe(400);
    expect(editCopilotCommand).not.toHaveBeenCalled();
  });

  it('[CPL-057] refuses read-only members and reports why a card cannot change', async () => {
    editCopilotCommand.mockRejectedValue(new CommandError('Too late', 409));
    expect((await patch()).status).toBe(409);
    flags.commands = false;
    expect((await patch()).status).toBe(503);
    requireOrgRole.mockResolvedValue({ userId: 'user-1', isReadOnly: true });
    expect((await patch()).status).toBe(403);
  });
});
