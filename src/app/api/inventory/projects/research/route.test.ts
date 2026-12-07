import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requireWriteRole, checkRateLimit, researchProject } = vi.hoisted(
  () => ({
    requireWriteRole: vi.fn(),
    checkRateLimit: vi.fn(),
    researchProject: vi.fn(),
  })
);

vi.mock('@/lib/auth/account', () => ({
  requireWriteRole,
  toErrorResponse: () => Response.json({ error: 'forbidden' }, { status: 403 }),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit,
  rateLimitResponse: () => Response.json({ error: 'slow' }, { status: 429 }),
  RATE_LIMITS: { projectResearch: { limit: 6, windowMs: 60_000 } },
}));
vi.mock('@/lib/projects/research', () => ({ researchProject }));

import { POST } from './route';

function post(body: unknown) {
  return POST(
    new Request('https://app.test/api/inventory/projects/research', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );
}

describe('[PRP-077] POST /api/inventory/projects/research', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireWriteRole.mockResolvedValue({ userId: 'user-1' });
    checkRateLimit.mockResolvedValue({ success: true });
  });

  it('looks the project up for a member who can edit and returns the draft', async () => {
    researchProject.mockResolvedValue({ builder: 'Lakeshore Homes' });

    const res = await post({
      name: ' Lakeshore Greens ',
      sublocality: 'Hoodi',
      city: 'Bengaluru',
    });

    expect(res.status).toBe(200);
    expect(requireWriteRole).toHaveBeenCalledWith('agent');
    expect(checkRateLimit).toHaveBeenCalledWith(
      'agent:projectResearch:user-1',
      expect.anything()
    );
    expect(researchProject).toHaveBeenCalledWith({
      name: 'Lakeshore Greens',
      sublocality: 'Hoodi',
      city: 'Bengaluru',
    });
    expect(await res.json()).toEqual({ data: { builder: 'Lakeshore Homes' } });
  });

  it('spends no lookup on a missing name, a refused caller or a rate limit', async () => {
    expect((await post({ name: 'ab' })).status).toBe(400);

    checkRateLimit.mockResolvedValueOnce({ success: false });
    expect((await post({ name: 'Lakeshore Greens' })).status).toBe(429);

    requireWriteRole.mockRejectedValueOnce(new Error('forbidden'));
    expect((await post({ name: 'Lakeshore Greens' })).status).toBe(403);

    expect(researchProject).not.toHaveBeenCalled();
  });

  it('reports a failed lookup as a failure, not as nothing found', async () => {
    researchProject.mockRejectedValue(new Error('upstream'));
    const res = await post({ name: 'Lakeshore Greens' });
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/look this project up/);
  });
});
