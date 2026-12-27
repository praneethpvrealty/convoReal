import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const run = vi.fn();

vi.mock('@/lib/storage/stored-file-deletion', () => ({
  runStorageDeletionJobs: () => run(),
}));

let GET: (req: Request) => Promise<Response>;
const url = 'http://localhost/api/cron/storage-deletions';

beforeEach(async () => {
  delete process.env.AUTOMATION_CRON_SECRET;
  delete process.env.CRON_SECRET;
  run.mockReset();
  run.mockResolvedValue({ completed: 2, open: 1 });
  vi.resetModules();
  ({ GET } = await import('./route'));
});

afterEach(() => {
  delete process.env.AUTOMATION_CRON_SECRET;
  delete process.env.CRON_SECRET;
});

describe('[ACC-020] storage-deletions cron', () => {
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

  it('runs the queued deletions for Vercel Cron', async () => {
    process.env.CRON_SECRET = 'top-secret';
    const res = await GET(
      new Request(url, { headers: { authorization: 'Bearer top-secret' } })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { completed: 2, open: 1 } });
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

  it('is registered in vercel.json', () => {
    const cfg = JSON.parse(readFileSync('vercel.json', 'utf8'));
    const entry = cfg.crons.find(
      (c: { path: string }) => c.path === '/api/cron/storage-deletions'
    );
    expect(entry?.schedule).toBeTruthy();
  });
});
