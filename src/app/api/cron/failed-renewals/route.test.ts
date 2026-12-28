import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const run = vi.hoisted(() => vi.fn());

vi.mock('@/lib/billing/failed-renewal', () => ({
  checkOverdueRenewals: run,
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => 'admin' }));

import { GET } from './route';

const call = (headers: Record<string, string> = {}) =>
  GET(
    new Request('http://localhost/api/cron/failed-renewals', {
      headers,
    })
  );
const authorised = { authorization: 'Bearer top-secret' };

beforeEach(() => {
  vi.stubEnv('AUTOMATION_CRON_SECRET', '');
  vi.stubEnv('CRON_SECRET', 'top-secret');
  run.mockReset();
  run.mockResolvedValue({ checked: 2, changed: 1, failed: 0 });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('[BIL-007] failed-renewals cron', () => {
  it('fails closed (503) when no secret is configured', async () => {
    vi.stubEnv('CRON_SECRET', '');
    expect((await call(authorised)).status).toBe(503);
    expect(run).not.toHaveBeenCalled();
  });

  it('rejects a wrong secret without checking anything', async () => {
    expect((await call({ 'x-cron-secret': 'guess' })).status).toBe(401);
    expect(run).not.toHaveBeenCalled();
  });

  it('checks the overdue renewals for Vercel Cron', async () => {
    const res = await call(authorised);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      data: { checked: 2, changed: 1, failed: 0 },
    });
    expect(run).toHaveBeenCalledExactlyOnceWith('admin');
  });

  it('fails the run when one could not be checked, so it shows in the cron history', async () => {
    run.mockResolvedValue({ checked: 2, changed: 1, failed: 1 });
    expect((await call(authorised)).status).toBe(500);
  });

  it('reports subscriptions that cannot be read as a 500', async () => {
    run.mockRejectedValue(new Error('db down'));
    expect((await call(authorised)).status).toBe(500);
  });

  it('is registered in vercel.json', () => {
    const { crons } = JSON.parse(readFileSync('vercel.json', 'utf8')) as {
      crons: { path: string; schedule: string }[];
    };
    expect(crons).toContainEqual({
      path: '/api/cron/failed-renewals',
      schedule: '35 * * * *',
    });
  });
});
