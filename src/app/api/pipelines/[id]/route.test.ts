import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

const auth = vi.hoisted(() => ({ asked: '', refuse: false }));
vi.mock('@/lib/auth/account', () => ({
  requireWriteRole: async (min: string) => {
    auth.asked = min;
    if (auth.refuse) throw new Error('Read-only members cannot make changes.');
    return { supabase: {}, accountId: 'acc-1', userId: 'user-1' };
  },
  toErrorResponse: (err: Error) =>
    NextResponse.json({ error: err.message }, { status: 403 }),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () => NextResponse.json({}, { status: 429 }),
  RATE_LIMITS: { adminAction: {} },
}));

const remove = vi.hoisted(() => vi.fn());
vi.mock('@/lib/pipelines/delete-pipeline', () => ({
  deletePipelineWithCleanup: remove,
}));

import { DELETE } from './route';

const call = () =>
  DELETE({} as never, { params: Promise.resolve({ id: 'pl-1' }) });

beforeEach(() => {
  auth.refuse = false;
  remove.mockReset();
});

describe('[PIPE-009] DELETE /api/pipelines/[id]', () => {
  it('deletes for an admin and reports the properties left behind', async () => {
    remove.mockResolvedValue({ ok: true, propertiesNotReopened: 2 });
    const res = await call();
    expect(auth.asked).toBe('admin');
    expect(remove).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'acc-1' }),
      'pl-1'
    );
    expect(await res.json()).toEqual({
      data: { deleted: true, properties_not_reopened: 2 },
    });
  });

  it('passes on the reason it was refused', async () => {
    remove.mockResolvedValue({
      ok: false,
      status: 409,
      error: 'A deal in this pipeline has an invoice on record',
      code: 'DEAL_HAS_INVOICE',
    });
    const res = await call();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: 'A deal in this pipeline has an invoice on record',
      code: 'DEAL_HAS_INVOICE',
    });
  });

  it('deletes nothing for somebody who may not', async () => {
    auth.refuse = true;
    expect((await call()).status).toBe(403);
    expect(remove).not.toHaveBeenCalled();
  });
});
