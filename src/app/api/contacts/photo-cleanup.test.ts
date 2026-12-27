import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;

let tables: { contacts: Row[] };
let db: ReturnType<typeof memorySupabase>;
const removeContactPhotos = vi.hoisted(() => vi.fn());

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    supabase: db,
    accountId: 'acc',
    userId: 'user-1',
    orgRole: 'org_manager',
  }),
  toErrorResponse: (err: unknown) =>
    Response.json({ error: String(err) }, { status: 500 }),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () => Response.json({}, { status: 429 }),
  RATE_LIMITS: { adminAction: {} },
}));
vi.mock('@/lib/contacts/photo-storage', () => ({ removeContactPhotos }));

import { DELETE } from './[id]/route';
import { POST as BULK } from './bulk/route';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

const bulk = (action: string) =>
  BULK(
    new NextRequest('http://localhost/api/contacts/bulk', {
      method: 'POST',
      body: JSON.stringify({ action, ids: [A, B], confirm: 'DELETE' }),
    })
  );

beforeEach(() => {
  removeContactPhotos.mockClear();
  tables = {
    contacts: [
      { id: A, account_id: 'acc', avatar_url: 'contact-photos/acc/a.jpg' },
      { id: B, account_id: 'acc', avatar_url: null },
    ],
  };
  db = memorySupabase(tables);
});

describe('[CTM-027] a deleted contact takes its photo along', () => {
  it('when deleted from its page', async () => {
    const res = await DELETE(
      new NextRequest(`http://localhost/api/contacts/${A}`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: A }) }
    );
    expect(res.status).toBe(200);
    expect(removeContactPhotos).toHaveBeenCalledExactlyOnceWith('acc', [
      'contact-photos/acc/a.jpg',
    ]);
  });

  it('when deleted in bulk', async () => {
    expect((await bulk('delete')).status).toBe(200);
    expect(tables.contacts).toEqual([]);
    expect(removeContactPhotos).toHaveBeenCalledExactlyOnceWith('acc', [
      'contact-photos/acc/a.jpg',
      null,
    ]);
  });

  it('but not when a bulk action only archives', async () => {
    expect((await bulk('archive')).status).toBe(200);
    expect(removeContactPhotos).not.toHaveBeenCalled();
  });
});
