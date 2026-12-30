import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Guards the auth gate + disabled short-circuit on the cleanup cron. The
 * engine itself is covered in src/lib/storage/image-cleanup.test.ts; here
 * the Supabase client is stubbed so getImageCleanupConfig() reads "no
 * config" → defaults (disabled), and the route returns skipped without
 * ever touching properties.
 */

const { sweepExpiredLookups, sweepExpiredPaymentRecords } = vi.hoisted(() => ({
  sweepExpiredLookups: vi.fn(async () => 0),
  sweepExpiredPaymentRecords: vi.fn(async () => 0),
}));

vi.mock('@/lib/maps/lookup-cache', () => ({ sweepExpiredLookups }));
vi.mock('@/lib/billing/deleted-workspace-payments', () => ({
  sweepExpiredPaymentRecords,
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => {
      const builder = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
      };
      return builder;
    },
  }),
}));

let GET: (req: Request) => Promise<Response>;
const url = 'http://localhost/api/cron/cleanup-images';

beforeEach(async () => {
  sweepExpiredLookups.mockClear();
  sweepExpiredPaymentRecords.mockClear();
  delete process.env.AUTOMATION_CRON_SECRET;
  delete process.env.CRON_SECRET;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
  vi.resetModules();
  ({ GET } = await import('./route'));
});

afterEach(() => {
  delete process.env.AUTOMATION_CRON_SECRET;
  delete process.env.CRON_SECRET;
});

describe('cleanup-images cron auth', () => {
  it('fails closed (503) when no secret is configured', async () => {
    const res = await GET(new Request(url));
    expect(res.status).toBe(503);
  });

  it('rejects a request with no credential (401)', async () => {
    process.env.AUTOMATION_CRON_SECRET = 'sekret';
    const res = await GET(new Request(url));
    expect(res.status).toBe(401);
  });

  it('rejects a wrong x-cron-secret of different length (401)', async () => {
    process.env.AUTOMATION_CRON_SECRET = 'sekret';
    const res = await GET(
      new Request(url, { headers: { 'x-cron-secret': 'no' } })
    );
    expect(res.status).toBe(401);
  });

  it('rejects a wrong same-length secret via constant-time compare (401)', async () => {
    process.env.AUTOMATION_CRON_SECRET = 'sekret';
    const res = await GET(
      new Request(url, { headers: { 'x-cron-secret': 'wrong6' } })
    );
    expect(res.status).toBe(401);
  });

  it('rejects a wrong Bearer token (401)', async () => {
    process.env.AUTOMATION_CRON_SECRET = 'sekret';
    const res = await GET(
      new Request(url, { headers: { authorization: 'Bearer nope' } })
    );
    expect(res.status).toBe(401);
  });
});

describe('cleanup-images disabled short-circuit', () => {
  it('returns skipped when authorized but config is disabled (default)', async () => {
    process.env.AUTOMATION_CRON_SECRET = 'sekret';
    const res = await GET(
      new Request(url, { headers: { 'x-cron-secret': 'sekret' } })
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ skipped: 'disabled' });
  });

  it('[PRP-025] sweeps expired maps lookups even while image cleanup is disabled', async () => {
    process.env.AUTOMATION_CRON_SECRET = 'sekret';
    await GET(new Request(url, { headers: { 'x-cron-secret': 'sekret' } }));
    expect(sweepExpiredLookups).toHaveBeenCalledTimes(1);
  });

  it('[BIL-011] erases expired payment records daily, even when the other sweep fails', async () => {
    process.env.AUTOMATION_CRON_SECRET = 'sekret';
    sweepExpiredLookups.mockRejectedValueOnce(new Error('down'));
    const res = await GET(
      new Request(url, { headers: { 'x-cron-secret': 'sekret' } })
    );
    expect(res.status).toBe(200);
    expect(sweepExpiredPaymentRecords).toHaveBeenCalledTimes(1);
  });

  it('never sweeps for an unauthorised caller', async () => {
    process.env.AUTOMATION_CRON_SECRET = 'sekret';
    await GET(new Request(url, { headers: { 'x-cron-secret': 'wrong6' } }));
    expect(sweepExpiredLookups).not.toHaveBeenCalled();
    expect(sweepExpiredPaymentRecords).not.toHaveBeenCalled();
  });

  it("accepts Vercel Cron's Authorization: Bearer against CRON_SECRET", async () => {
    process.env.CRON_SECRET = 'vercel-secret';
    const res = await GET(
      new Request(url, { headers: { authorization: 'Bearer vercel-secret' } })
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ skipped: 'disabled' });
  });
});
