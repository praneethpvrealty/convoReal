import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  requireOrgRole,
  checkRateLimit,
  undoCopilotCommand,
  CommandError,
  flags,
} = vi.hoisted(() => ({
  requireOrgRole: vi.fn(),
  checkRateLimit: vi.fn(),
  undoCopilotCommand: vi.fn(),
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
  undoCopilotCommand,
  CommandError,
}));

vi.mock('@/lib/copilot/config', () => ({
  get COPILOT_COMMANDS_ENABLED() {
    return flags.commands;
  },
}));

vi.mock('@/lib/auth/account', () => ({
  ForbiddenError: class ForbiddenError extends Error {},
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
  RATE_LIMITS: { copilotAction: { limit: 12, windowMs: 60_000 } },
}));

import { POST } from './route';

const actionId = '33333333-3333-4333-8333-333333333333';

function post(overrides: Record<string, unknown> = {}) {
  return POST(
    new Request('http://test/api/copilot/actions/undo', {
      method: 'POST',
      body: JSON.stringify({
        actionId,
        type: 'update_property',
        platform: 'mobile',
        ...overrides,
      }),
    })
  );
}

beforeEach(() => {
  flags.commands = true;
  requireOrgRole.mockReset().mockResolvedValue({
    userId: 'user-1',
    accountId: 'account-1',
    isReadOnly: false,
  });
  checkRateLimit.mockReset().mockResolvedValue({ success: true });
  undoCopilotCommand.mockReset().mockResolvedValue({
    actionId,
    type: 'update_property',
    status: 'undone',
  });
});

describe('POST /api/copilot/actions/undo', () => {
  it('[CPL-013] undoes a record update for an agent', async () => {
    const response = await post();
    expect(response.status).toBe(200);
    expect(requireOrgRole).toHaveBeenCalledWith('org_agent');
    expect(undoCopilotCommand).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'account-1' }),
      { actionId, type: 'update_property', platform: 'mobile' }
    );
  });

  it('[CPL-013] refuses a read-only member', async () => {
    requireOrgRole.mockResolvedValue({
      userId: 'user-1',
      accountId: 'account-1',
      isReadOnly: true,
    });
    const response = await post();
    expect(response.status).toBe(403);
    expect(undoCopilotCommand).not.toHaveBeenCalled();
  });

  it('[CPL-013] accepts only record updates', async () => {
    const response = await post({ type: 'create_event' });
    expect(response.status).toBe(400);
    expect(undoCopilotCommand).not.toHaveBeenCalled();
  });

  it('[CPL-013] passes through a refusal from the store', async () => {
    undoCopilotCommand.mockRejectedValue(
      new CommandError('This listing was edited after your change.', 409)
    );
    const response = await post();
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain('edited after');
  });

  it('[CPL-009] answers 503 when commands are switched off', async () => {
    flags.commands = false;
    const response = await post();
    expect(response.status).toBe(503);
    expect(undoCopilotCommand).not.toHaveBeenCalled();
  });
});
