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
        const down = { data: null, error: { message: 'down' } };
        const failing = {
          select: () => failing,
          eq: () => failing,
          limit: async () => down,
          then: (resolve: (value: typeof down) => void) => resolve(down),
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
    new NextRequest('http://test/api/buyer/account', {
      method: 'DELETE',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({}) }
  );

const consentOf = (id: string) =>
  state.tables.contacts.find((c) => c.id === id)?.buyer_alerts_consent;

beforeEach(() => {
  state.tables = {
    accounts: [{ id: 'acct-a', owner_user_id: 'owner-of-a' }],
    profiles: [{ id: 'profile-2', user_id: 'owner-of-a' }],
    den_users: [],
    buyer_users: [
      { id: 'buyer-1', auth_user_id: 'user-1', phone: '+919900277111' },
      { id: 'buyer-2', auth_user_id: 'user-2', phone: '+919900277222' },
    ],
    buyer_contact_links: [
      {
        id: 'link-1',
        buyer_user_id: 'buyer-1',
        account_id: 'acct-a',
        contact_id: 'contact-1',
        status: 'active',
      },
      {
        id: 'link-2',
        buyer_user_id: 'buyer-1',
        account_id: 'acct-b',
        contact_id: 'contact-2',
        status: 'active',
      },
      {
        id: 'link-3',
        buyer_user_id: 'buyer-1',
        account_id: 'acct-c',
        contact_id: 'contact-3',
        status: 'revoked',
      },
      {
        id: 'link-4',
        buyer_user_id: 'buyer-2',
        account_id: 'acct-a',
        contact_id: 'contact-4',
        status: 'active',
      },
    ],
    contacts: [
      { id: 'contact-1', buyer_alerts_consent: 'granted' },
      { id: 'contact-2', buyer_alerts_consent: 'pending' },
      { id: 'contact-3', buyer_alerts_consent: 'granted' },
      { id: 'contact-4', buyer_alerts_consent: 'granted' },
    ],
  };
  state.signedIn = true;
  state.deletedLogins = [];
  state.failingTable = null;
  state.loginDeleteError = null;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

const buyerIds = () => state.tables.buyer_users.map((row) => row.id);

describe('[ACC-041] deleting a buyer portal identity', () => {
  it('[ACC-041] deletes a login that is used for nothing else', async () => {
    const res = await remove();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, loginDeleted: true });
    expect(state.deletedLogins).toEqual(['user-1']);
    expect(buyerIds()).toEqual(['buyer-2']);
  });

  it('[ACC-041] stops the alerts of every agency the buyer is linked to and no one else', async () => {
    await remove();

    expect(consentOf('contact-1')).toBe('declined');
    expect(consentOf('contact-2')).toBe('declined');
    expect(consentOf('contact-3')).toBe('granted');
    expect(consentOf('contact-4')).toBe('granted');
    expect(state.tables.contacts).toHaveLength(4);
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
      { id: 'acct-d', owner_user_id: 'user-1' },
    ],
    [
      'a property owner in the owner portal',
      'den_users',
      { id: 'den-1', auth_user_id: 'user-1' },
    ],
  ])(
    '[ACC-041] removes only the portal when the login is also %s',
    async (_label, table, row) => {
      state.tables[table].push(row);

      const res = await remove();

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, loginDeleted: false });
      expect(state.deletedLogins).toEqual([]);
      expect(state.tables[table]).toContainEqual(row);
      expect(buyerIds()).toEqual(['buyer-2']);
      expect(consentOf('contact-1')).toBe('declined');
    }
  );

  it.each(['profiles', 'accounts', 'den_users', 'buyer_contact_links'])(
    '[ACC-041] changes nothing when %s cannot be read',
    async (table) => {
      state.failingTable = table;

      const res = await remove();

      expect(res.status).toBe(500);
      expect(state.deletedLogins).toEqual([]);
      expect(buyerIds()).toEqual(['buyer-1', 'buyer-2']);
      expect(consentOf('contact-1')).toBe('granted');
    }
  );

  it('[ACC-041] leaves the portal in place when the login cannot be deleted, so it can be tried again', async () => {
    state.loginDeleteError = { message: 'Database error deleting user' };

    expect((await remove()).status).toBe(500);
    expect(buyerIds()).toEqual(['buyer-1', 'buyer-2']);
    expect(consentOf('contact-1')).toBe('granted');

    state.loginDeleteError = null;
    expect((await remove()).status).toBe(200);
    expect(state.deletedLogins).toEqual(['user-1']);
  });

  it('[ACC-041] needs a session, a buyer identity and the typed confirmation', async () => {
    expect((await remove({})).status).toBe(400);
    state.signedIn = false;
    expect((await remove()).status).toBe(401);
    expect(state.deletedLogins).toEqual([]);
    expect(buyerIds()).toEqual(['buyer-1', 'buyer-2']);

    state.signedIn = true;
    state.tables.buyer_users = [];
    expect((await remove()).status).toBe(403);
    expect(state.deletedLogins).toEqual([]);
  });
});
