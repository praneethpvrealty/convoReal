import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = { admin: true };

vi.mock('@/lib/auth/account', () => ({
  toErrorResponse: () => Response.json({ error: 'Forbidden' }, { status: 403 }),
}));

vi.mock('@/lib/auth/platform-admin', () => ({
  requirePlatformAdmin: async () => {
    if (!state.admin) throw new Error('forbidden');
    return { userId: 'admin-1' };
  },
}));

const rpc = vi.fn(async () => ({
  data: [
    {
      account_id: 'done',
      account_name: 'Done Realty',
      created_at: '2026-06-01T00:00:00Z',
      owner_name: 'Asha',
      owner_email: 'asha@example.com',
      owner_phone: '919800000000',
      members: '2',
      whatsapp_connected: true,
      properties: '40',
      contacts: '90',
      last_active_at: new Date().toISOString(),
    },
    {
      account_id: 'stuck',
      account_name: 'Stuck Homes',
      created_at: '2026-12-12T00:00:00Z',
      owner_name: 'Ravi',
      owner_email: 'ravi@example.com',
      owner_phone: null,
      members: '1',
      whatsapp_connected: false,
      properties: '0',
      contacts: '0',
      last_active_at: null,
    },
  ],
  error: null,
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({ rpc }),
}));

const { GET } = await import('./route');

beforeEach(() => {
  state.admin = true;
  rpc.mockClear();
});

describe('[ORG-004] GET /api/admin/account-activation', () => {
  it('refuses anyone who is not a platform admin', async () => {
    state.admin = false;
    const res = await GET();
    expect(res.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('returns each workspace with its step, stalled first', async () => {
    const body = await (await GET()).json();
    expect(rpc).toHaveBeenCalledWith('admin_account_activation');
    expect(
      body.data.map((a: { accountId: string; step: string }) => [
        a.accountId,
        a.step,
      ])
    ).toEqual([
      ['stuck', 'add_listing'],
      ['done', 'active'],
    ]);
    expect(body.data[1].properties).toBe(40);
  });
});
