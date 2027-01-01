import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requireWriteRole, checkRateLimit } = vi.hoisted(() => ({
  requireWriteRole: vi.fn(),
  checkRateLimit: vi.fn(),
}));

vi.mock('@/lib/auth/account', () => ({
  requireWriteRole,
  toErrorResponse: () => Response.json({ error: 'no' }, { status: 403 }),
}));
vi.mock('@/lib/copilot/config', () => ({ COPILOT_LIVE_ENABLED: true }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit,
  rateLimitResponse: () => Response.json({}, { status: 429 }),
  RATE_LIMITS: { adminAction: {} },
}));

import { POST } from './route';

const CONTACT = '11111111-1111-4111-8111-111111111111';
const NOTE = '22222222-2222-4222-8222-222222222222';
const note = {
  id: NOTE,
  contactId: CONTACT,
  text: ' Wants possession by March. ',
};

interface Rows {
  contact: { id: string } | null;
  saved: { id: string } | null;
  insertError: { code: string; message: string } | null;
}

function client(rows: Rows) {
  const inserted: unknown[] = [];
  const filters: Array<[string, string, string]> = [];
  const supabase = {
    from: (table: string) => ({
      select: () => {
        const query = {
          eq: (column: string, value: string) => {
            filters.push([table, column, value]);
            return query;
          },
          maybeSingle: async () => ({
            data: table === 'contacts' ? rows.contact : rows.saved,
            error: null,
          }),
        };
        return query;
      },
      insert: async (row: unknown) => {
        inserted.push(row);
        return { error: rows.insertError };
      },
    }),
  };
  return { supabase, inserted, filters };
}

const post = (body: unknown) =>
  POST(
    new Request('http://localhost/api/copilot/live/note', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );

function signIn(rows: Partial<Rows> = {}) {
  const made = client({
    contact: { id: CONTACT },
    saved: null,
    insertError: null,
    ...rows,
  });
  requireWriteRole.mockResolvedValue({
    userId: 'user',
    accountId: 'acct',
    supabase: made.supabase,
  });
  return made;
}

beforeEach(() => {
  vi.clearAllMocks();
  checkRateLimit.mockResolvedValue({ success: true });
});

describe('POST /api/copilot/live/note', () => {
  it('[CPL-059] saves the note on the contact as the member, inside their account', async () => {
    const { inserted, filters } = signIn();
    const res = await post({ note });
    expect(res.status).toBe(201);
    expect(requireWriteRole).toHaveBeenCalledWith('agent');
    expect(inserted).toEqual([
      {
        id: NOTE,
        contact_id: CONTACT,
        user_id: 'user',
        account_id: 'acct',
        note_text: 'Wants possession by March.',
      },
    ]);
    expect(filters).toEqual([
      ['contacts', 'account_id', 'acct'],
      ['contacts', 'id', CONTACT],
    ]);
    expect((await res.json()).data.navigateTo).toBe(
      `/contacts?contactId=${CONTACT}`
    );
  });

  it('[CPL-059] saves nothing more on a second tap', async () => {
    const { filters } = signIn({
      insertError: { code: '23505', message: 'duplicate key' },
      saved: { id: NOTE },
    });
    const res = await post({ note });
    expect(res.status).toBe(200);
    expect(filters.slice(2)).toEqual([
      ['contact_notes', 'account_id', 'acct'],
      ['contact_notes', 'contact_id', CONTACT],
      ['contact_notes', 'id', NOTE],
    ]);

    signIn({ insertError: { code: '23505', message: 'duplicate key' } });
    expect((await post({ note })).status).toBe(409);
  });

  it('[CPL-059] refuses a contact outside the account, a bad note, a flood and a viewer', async () => {
    const gone = signIn({ contact: null });
    expect((await post({ note })).status).toBe(404);
    expect(gone.inserted).toEqual([]);

    const bad = signIn();
    for (const body of [
      {},
      { note: { ...note, id: 'x' } },
      { note: { ...note, contactId: 'x' } },
      { note: { ...note, text: '  ' } },
      { note: { ...note, text: 'a'.repeat(1001) } },
    ]) {
      expect((await post(body)).status).toBe(400);
    }
    expect(bad.inserted).toEqual([]);

    checkRateLimit.mockResolvedValue({ success: false });
    expect((await post({ note })).status).toBe(429);

    requireWriteRole.mockRejectedValue(new Error('read only'));
    expect((await post({ note })).status).toBe(403);
  });
});
