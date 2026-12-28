import { beforeEach, describe, expect, it, vi } from 'vitest';

const events: string[] = [];
const deletionJobs: Record<string, unknown>[] = [];
let clearedRows: { id: string }[] = [];

function properties() {
  let isUpdate = false;
  const chain = {
    select: () => chain,
    eq: () => chain,
    update: () => {
      isUpdate = true;
      return chain;
    },
    maybeSingle: async () => ({
      data: {
        id: 'p-1',
        video_url: 'property-videos/acc-1/old.mp4',
        video_status: 'ready',
        youtube_status: null,
      },
      error: null,
    }),
    then: <T>(resolve: (value: unknown) => T) => {
      if (isUpdate) events.push('clear');
      return Promise.resolve({ data: clearedRows, error: null }).then(resolve);
    },
  };
  return chain;
}

vi.mock('ioredis', () => ({ default: class {} }));
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: 'acc-1',
    userId: 'user-1',
    supabase: { from: properties },
  }),
  toErrorResponse: () => Response.json({ error: 'failed' }, { status: 500 }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        events.push('queue');
        deletionJobs.push(row);
        return { error: null };
      },
    }),
  }),
}));

import { DELETE } from './route';

const remove = () =>
  DELETE(new Request('http://test', { method: 'DELETE' }), {
    params: Promise.resolve({ id: 'p-1' }),
  });

beforeEach(() => {
  events.length = 0;
  deletionJobs.length = 0;
  clearedRows = [{ id: 'p-1' }];
});

describe('[MED-007] DELETE /api/properties/[id]/generate-video', () => {
  it('takes the video off the listing first, then queues the file', async () => {
    expect((await remove()).status).toBe(200);
    expect(events).toEqual(['clear', 'queue']);
    expect(deletionJobs).toEqual([
      {
        kind: 'files',
        owner_id: 'acc-1',
        paths: ['property-videos/acc-1/old.mp4'],
      },
    ]);
  });

  it('keeps the file when the listing could not be changed', async () => {
    clearedRows = [];
    expect((await remove()).status).toBe(404);
    expect(deletionJobs).toEqual([]);
  });
});
