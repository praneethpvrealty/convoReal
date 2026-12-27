import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  gate: { allowed: true } as { allowed: boolean; reason?: string },
  ensure: vi.fn(),
  read: vi.fn(),
}));

vi.mock('@/lib/auth/account', () => {
  const ctx = async () => ({
    supabase: {},
    accountId: 'acc-1',
    userId: 'user-1',
    account: { name: 'Skyline Realty' },
  });
  return {
    getCurrentAccount: ctx,
    requireWriteRole: ctx,
    toErrorResponse: (err: unknown) => {
      throw err;
    },
  };
});
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () => Response.json({}, { status: 429 }),
  RATE_LIMITS: { adminAction: {} },
}));
vi.mock('@/lib/billing/gates', () => ({
  checkPlanLimit: async () => h.gate,
}));
vi.mock('@/lib/whatsapp/broadcast-update-template', async (original) => ({
  ...(await original<object>()),
  ensureBroadcastUpdateTemplate: h.ensure,
  readBroadcastUpdateTemplateState: h.read,
}));

import { GET, POST } from './route';

const noRow = {
  status: null,
  template: null,
  rejectionReason: null,
  setupError: null,
};

beforeEach(() => {
  h.gate = { allowed: true };
  h.ensure.mockReset().mockResolvedValue({ ...noRow, status: 'PENDING' });
  h.read.mockReset().mockResolvedValue(noRow);
});

describe('[BIL-004] /api/broadcasts/template', () => {
  it('tells the composer when the plan cannot send, and registers nothing with Meta', async () => {
    h.gate = { allowed: false, reason: 'Upgrade to send broadcasts' };
    for (const handler of [GET, POST]) {
      const { data } = await (await handler()).json();
      expect(data.planBlockReason).toBe('Upgrade to send broadcasts');
    }
    expect(h.ensure).not.toHaveBeenCalled();
  });

  it('registers the message format as before when the plan allows it', async () => {
    const { data } = await (await POST()).json();
    expect(data).toMatchObject({ status: 'PENDING', planBlockReason: null });
    expect(h.ensure).toHaveBeenCalledWith('acc-1');
  });
});
