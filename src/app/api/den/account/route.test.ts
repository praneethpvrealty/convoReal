import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { memorySupabase } from '@/test/memory-supabase';

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  signedIn: true,
  deletedLogins: [] as string[],
  failingTable: null as string | null,
  loginDeleteError: null as { message: string } | null,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: state.signedIn ? { id: 'user-1' } : null },
        error: null,
      }),
    },
  }),
}));

const CASCADES_FROM_LOGIN = [
  ['profiles', 'user_id'],
  ['den_users', 'auth_user_id'],
  ['buyer_users', 'auth_user_id'],
] as const;

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const db = memorySupabase(state.tables);
    return {
      from: (table: string) => {
        if (table !== state.failingTable) return db.from(table);
        const failing = {
          select: () => failing,
          delete: () => failing,
          eq: () => failing,
          limit: async () => ({ data: null, error: { message: 'down' } }),
        };
        return failing;
      },
      auth: {
        admin: {
          deleteUser: async (id: string) => {
            if (state.loginDeleteError) {
              return { error: state.loginDeleteError };
            }
            if (state.tables.accounts.some((a) => a.owner_user_id === id)) {
              return { error: { message: 'Database error deleting user' } };
            }
            state.deletedLogins.push(id);
            for (const [table, column] of CASCADES_FROM_LOGIN) {
              state.tables[table] = state.tables[table].filter(
                (row) => row[column] !== id
              );
            }
            return { error: null };
          },
        },
      },
    };
  },
}));

import { DELETE } from './route';

const remove = (body: unknown = { confirm: 'DELETE' }) =>
  DELETE(
    new NextRequest('http://test/api/den/account', {
      method: 'DELETE',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({}) }
  );

const consentOf = (id: string) =>
  state.tables.contacts.find((c) => c.id === id)?.owner_digest_consent;

beforeEach(() => {
  state.tables = {
    accounts: [{ id: 'acct-a', owner_user_id: 'owner-of-a' }],
    profiles: [{ id: 'profile-2', user_id: 'owner-of-a' }],
    den_users: [
      { id: 'den-1', auth_user_id: 'user-1', phone: '+919900277111' },
      { id: 'den-2', auth_user_id: 'user-2', phone: '+919900277222' },
    ],
    buyer_users: [],
    den_contact_links: [
      {
        id: 'link-1',
        den_user_id: 'den-1',
        account_id: 'acct-a',
        contact_id: 'contact-1',
        status: 'active',
      },
    ],
    contacts: [
      { id: 'contact-1', owner_digest_consent: 'granted' },
      { id: 'contact-2', owner_digest_consent: 'granted' },
    ],
  };
  state.signedIn = true;
  state.deletedLogins = [];
  state.failingTable = null;
  state.loginDeleteError = null;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

describe('[ACC-031] deleting an owner portal identity', () => {
  it('[ACC-031] deletes a login that is used for nothing else', async () => {
    const res = await remove();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, loginDeleted: true });
    expect(state.deletedLogins).toEqual(['user-1']);
    expect(state.tables.den_users.map((row) => row.id)).toEqual(['den-2']);
    expect(consentOf('contact-1')).toBe('declined');
    expect(consentOf('contact-2')).toBe('granted');
  });

  it.each([
    [
      'a member of a workspace',
      'profiles',
      { id: 'profile-1', user_id: 'user-1' },
    ],
    [
      'the owner of a workspace',
      'accounts',
      { id: 'acct-b', owner_user_id: 'user-1' },
    ],
    [
      'a buyer in the buyer portal',
      'buyer_users',
      { id: 'buyer-1', auth_user_id: 'user-1' },
    ],
  ])(
    '[ACC-031] removes only the portal when the login is also %s',
    async (_label, table, row) => {
      state.tables[table].push(row);

      const res = await remove();

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, loginDeleted: false });
      expect(state.deletedLogins).toEqual([]);
      expect(state.tables[table]).toContainEqual(row);
      expect(state.tables.den_users.map((den) => den.id)).toEqual(['den-2']);
      expect(consentOf('contact-1')).toBe('declined');
    }
  );

  it.each(['profiles', 'accounts', 'buyer_users'])(
    '[ACC-031] changes nothing when the %s check cannot be read',
    async (table) => {
      state.failingTable = table;

      const res = await remove();

      expect(res.status).toBe(500);
      expect(state.deletedLogins).toEqual([]);
      expect(state.tables.den_users).toHaveLength(2);
      expect(consentOf('contact-1')).toBe('granted');
    }
  );

  it('[ACC-031] leaves the portal in place when the login cannot be deleted, so it can be tried again', async () => {
    state.loginDeleteError = { message: 'Database error deleting user' };

    expect((await remove()).status).toBe(500);
    expect(state.tables.den_users).toHaveLength(2);
    expect(consentOf('contact-1')).toBe('granted');

    state.loginDeleteError = null;
    expect((await remove()).status).toBe(200);
    expect(state.deletedLogins).toEqual(['user-1']);
  });

  it('[ACC-031] needs a session and the typed confirmation', async () => {
    expect((await remove({})).status).toBe(400);
    state.signedIn = false;
    expect((await remove()).status).toBe(401);
    expect(state.deletedLogins).toEqual([]);
    expect(state.tables.den_users).toHaveLength(2);
  });
});
