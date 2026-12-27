import { beforeEach, describe, expect, it, vi } from 'vitest';

import { memorySupabase } from '@/test/memory-supabase';

const MINE = '11111111-1111-4111-8111-111111111111';
const PLAIN = '22222222-2222-4222-8222-222222222222';
const FOREIGN = '33333333-3333-4333-8333-333333333333';

let db: ReturnType<typeof memorySupabase>;
const sign = vi.hoisted(() => vi.fn());

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    supabase: db,
    accountId: 'acc',
    userId: 'user-1',
  }),
  toErrorResponse: (err: unknown) =>
    Response.json({ error: String(err) }, { status: 500 }),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () => Response.json({}, { status: 429 }),
}));
vi.mock('@/lib/contacts/photo-storage', () => ({ signContactPhotos: sign }));

import { POST } from './route';

const ask = (body: unknown) =>
  POST(
    new Request('http://localhost/api/contacts/photos', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );

beforeEach(() => {
  vi.clearAllMocks();
  db = memorySupabase({
    contacts: [
      { id: MINE, account_id: 'acc', avatar_url: 'contact-photos/acc/1.jpg' },
      { id: PLAIN, account_id: 'acc', avatar_url: null },
      { id: FOREIGN, account_id: 'b', avatar_url: 'contact-photos/b/1.jpg' },
    ],
  });
  sign.mockResolvedValue({ [MINE]: 'https://signed/1' });
});

describe('[CTM-027] POST /api/contacts/photos', () => {
  it("signs only the caller's own contacts that have a photo", async () => {
    const res = await ask({ ids: [MINE, PLAIN, FOREIGN, MINE] });
    expect(await res.json()).toEqual({ data: { [MINE]: 'https://signed/1' } });
    const [accountId, rows] = sign.mock.calls[0];
    expect(accountId).toBe('acc');
    expect(rows.map((row: { id: string }) => row.id)).toEqual([MINE]);
  });

  it('answers an empty or malformed ask without signing', async () => {
    for (const body of [{}, { ids: [] }, { ids: ['nope', 7] }, null]) {
      expect(await (await ask(body)).json()).toEqual({ data: {} });
    }
    expect(sign).not.toHaveBeenCalled();
  });

  it('refuses more than one batch', async () => {
    const ids = Array.from(
      { length: 101 },
      (_, i) => `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`
    );
    expect((await ask({ ids })).status).toBe(400);
  });
});
