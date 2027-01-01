import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requireWriteRole, createLiveInvoice, checkRateLimit } = vi.hoisted(
  () => ({
    requireWriteRole: vi.fn(),
    createLiveInvoice: vi.fn(),
    checkRateLimit: vi.fn(),
  })
);

vi.mock('@/lib/auth/account', () => ({
  requireWriteRole,
  toErrorResponse: () => Response.json({ error: 'no' }, { status: 403 }),
}));
vi.mock('@/lib/copilot/config', () => ({ COPILOT_LIVE_ENABLED: true }));
vi.mock('@/lib/copilot/live/invoice-draft', () => ({ createLiveInvoice }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit,
  rateLimitResponse: () => Response.json({}, { status: 429 }),
  RATE_LIMITS: { adminAction: {} },
}));

import { POST } from './route';

const CONTACT = '11111111-1111-4111-8111-111111111111';
const post = (body: unknown) =>
  POST(
    new Request('http://localhost/api/copilot/live/invoice', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );

beforeEach(() => {
  vi.clearAllMocks();
  requireWriteRole.mockResolvedValue({ userId: 'user', accountId: 'acct' });
  checkRateLimit.mockResolvedValue({ success: true });
  createLiveInvoice.mockResolvedValue({
    navigateTo: '/deals/d',
    existing: false,
  });
});

describe('POST /api/copilot/live/invoice', () => {
  it('[CPL-052] creates the draft for an agent and says where it is', async () => {
    const res = await post({
      invoice: { contactId: CONTACT, percent: 1, gst: '18%' },
      source: 'mobile',
    });
    expect(res.status).toBe(201);
    expect(requireWriteRole).toHaveBeenCalledWith('agent');
    expect(createLiveInvoice.mock.calls[0].slice(1, 3)).toEqual([
      { contactId: CONTACT, percent: 1, gst: 18 },
      'mobile',
    ]);
    expect((await res.json()).data.navigateTo).toBe('/deals/d');
  });

  it('[CPL-052] refuses a viewer, a flood and a request with no customer', async () => {
    expect((await post({ invoice: {} })).status).toBe(400);
    checkRateLimit.mockResolvedValue({ success: false });
    expect((await post({ invoice: { contactId: CONTACT } })).status).toBe(429);
    requireWriteRole.mockRejectedValue(new Error('viewer'));
    expect((await post({ invoice: { contactId: CONTACT } })).status).toBe(403);
    expect(createLiveInvoice).not.toHaveBeenCalled();
  });
});
