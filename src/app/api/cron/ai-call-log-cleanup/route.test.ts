import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const run = vi.fn();
const runResults = vi.fn();

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({}) }));
vi.mock('@/lib/ai/call-log-retention', () => ({
  deleteOldAiCallLogs: () => run(),
}));

vi.mock('@/lib/copilot/live/saved-results', () => ({
  deleteOldLiveResults: () => runResults(),
}));

let GET: (req: Request) => Promise<Response>;
const url = 'http://localhost/api/cron/ai-call-log-cleanup';

beforeEach(async () => {
  delete process.env.AUTOMATION_CRON_SECRET;
  delete process.env.CRON_SECRET;
  run.mockReset();
  run.mockResolvedValue(3);
  runResults.mockReset();
  runResults.mockResolvedValue(2);
  vi.resetModules();
  ({ GET } = await import('./route'));
});

afterEach(() => {
  delete process.env.AUTOMATION_CRON_SECRET;
  delete process.env.CRON_SECRET;
});

describe('[ACC-045] ai-call-log-cleanup cron', () => {
  it('fails closed (503) when no secret is configured', async () => {
    const res = await GET(new Request(url));
    expect(res.status).toBe(503);
    expect(run).not.toHaveBeenCalled();
  });

  it('rejects a wrong secret without deleting anything', async () => {
    process.env.CRON_SECRET = 'top-secret';
    const res = await GET(
      new Request(url, { headers: { 'x-cron-secret': 'guess' } })
    );
    expect(res.status).toBe(401);
    expect(run).not.toHaveBeenCalled();
  });

  it('deletes old entries for Vercel Cron', async () => {
    process.env.CRON_SECRET = 'top-secret';
    const res = await GET(
      new Request(url, { headers: { authorization: 'Bearer top-secret' } })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      data: { deleted: 3, liveResults: 2 },
    });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('reports a failed run as a 500', async () => {
    process.env.CRON_SECRET = 'top-secret';
    run.mockRejectedValue(new Error('db down'));
    const res = await GET(
      new Request(url, { headers: { 'x-cron-secret': 'top-secret' } })
    );
    expect(res.status).toBe(500);
  });

  it('[CPL-051] reports a failed clear of old Helper results as a 500', async () => {
    process.env.CRON_SECRET = 'top-secret';
    runResults.mockRejectedValue(new Error('db down'));
    const res = await GET(
      new Request(url, { headers: { 'x-cron-secret': 'top-secret' } })
    );
    expect(res.status).toBe(500);
  });

  it('is registered in vercel.json', () => {
    const cfg = JSON.parse(readFileSync('vercel.json', 'utf8'));
    const entry = cfg.crons.find(
      (c: { path: string }) => c.path === '/api/cron/ai-call-log-cleanup'
    );
    expect(entry?.schedule).toBeTruthy();
  });
});
