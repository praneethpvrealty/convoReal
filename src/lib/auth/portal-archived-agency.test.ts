import { beforeEach, describe, expect, it, vi } from 'vitest';

import { memorySupabase, withFailingTable } from '@/test/memory-supabase';

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  failing: null as string | null,
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const db = memorySupabase(state.tables);
    return state.failing ? withFailingTable(db, state.failing) : db;
  },
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: 'login-1' } }, error: null }),
    },
  }),
}));

import { getBuyerContext } from '@/lib/buyer/auth';
import { getDenContext } from '@/lib/den/auth';

const link = (id: string, status: string) => ({
  id,
  account_id: `acc-${id}`,
  contact_id: `contact-${id}`,
  den_user_id: 'person-1',
  buyer_user_id: 'person-1',
  status: 'active',
  account: { id: `acc-${id}`, name: id, status },
});

beforeEach(() => {
  state.failing = null;
  const person = { id: 'person-1', auth_user_id: 'login-1', phone: '1' };
  const links = [link('open', 'active'), link('closed', 'archived')];
  state.tables = {
    den_users: [person],
    buyer_users: [person],
    den_contact_links: links,
    buyer_contact_links: links,
  };
});

describe.each([
  ['owner', getDenContext, 'den_contact_links'],
  ['buyer', getBuyerContext, 'buyer_contact_links'],
] as const)('[SAF-006] Portfolio for an %s', (_, context, table) => {
  it('leaves out an agency whose workspace is archived', async () => {
    const { links } = await context();
    expect(links.map((l) => l.agencyName)).toEqual(['open']);
  });

  it('opens nothing when the agencies cannot be read', async () => {
    state.failing = table;
    await expect(context()).rejects.toThrow('db down');
  });
});
