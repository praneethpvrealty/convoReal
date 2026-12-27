import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  gate: { allowed: true } as { allowed: boolean; reason?: string },
  ensure: vi.fn(),
}));

vi.mock('@/lib/auth/account', () => {
  const row: Record<string, unknown> = {
    maybeSingle: async () => ({ data: null, error: null }),
  };
  for (const step of ['select', 'eq', 'order', 'limit']) row[step] = () => row;
  const ctx = async () => ({
    supabase: { from: () => row },
    accountId: 'acc-1',
    userId: 'user-1',
  });
  return {
    getCurrentAccount: ctx,
    requireRole: ctx,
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
vi.mock('@/lib/billing/gates', async (original) => ({
  ...(await original<object>()),
  checkPlanLimit: async () => h.gate,
}));
vi.mock('@/lib/whatsapp/occasion-greeting-template', () => ({
  OCCASION_GREETING_TEMPLATE_NAME: 'occasion_greeting',
  ensureOccasionGreetingTemplate: h.ensure,
}));

import { GET, POST } from './route';

beforeEach(() => {
  h.gate = { allowed: true };
  h.ensure
    .mockReset()
    .mockResolvedValue({ status: 'PENDING', rejectionReason: null });
});

describe('[BIL-004] /api/greetings/template', () => {
  it('gives the plan reason and registers nothing with Meta when the plan cannot send', async () => {
    h.gate = { allowed: false, reason: 'Upgrade to send broadcasts' };
    expect((await (await GET()).json()).data).toMatchObject({
      status: null,
      planBlockReason: 'Upgrade to send broadcasts',
    });
    const refused = await POST();
    expect(refused.status).toBe(402);
    expect((await refused.json()).error).toBe('Upgrade to send broadcasts');
    expect(h.ensure).not.toHaveBeenCalled();
  });

  it('registers the greeting format as before when the plan allows it', async () => {
    expect((await (await GET()).json()).data.planBlockReason).toBeNull();
    expect((await (await POST()).json()).data.status).toBe('PENDING');
    expect(h.ensure).toHaveBeenCalledWith('acc-1');
  });
});
