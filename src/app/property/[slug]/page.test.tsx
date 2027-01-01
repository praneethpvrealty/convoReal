import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  grantMemberCookie,
  mintGrantMemberSession,
  mintMemberViewToken,
} from '@/lib/pulse/member-view';

const ID = '00000000-0000-4000-8000-000000000031';
const state = vi.hoisted(() => ({
  cookies: {} as Record<string, string>,
  views: 0,
}));

vi.mock('next/headers', () => ({
  headers: async () => ({ get: () => 'www.convoreal.com' }),
  cookies: async () => ({
    get: (key: string) =>
      state.cookies[key] ? { value: state.cookies[key] } : undefined,
  }),
}));
vi.mock('next/cache', () => ({ unstable_cache: <T,>(fn: T) => fn }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({}) }));
vi.mock('@/components/showcase/showcase-view', () => ({
  ShowcaseView: () => null,
}));
vi.mock('@/lib/inventory/share-grants', () => ({
  grantedReveals: () => ({}),
  resolveShareGrant: async () => ({
    id: 'grant-1',
    account_id: 'acct-1',
    property_id: ID,
    token: 'grant-token',
  }),
  trackGrantView: async () => {
    state.views += 1;
  },
}));
vi.mock('@/lib/showcase/public-data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/showcase/public-data')>()),
  cachedResolvePropertyById: async () => ({
    id: ID,
    account_id: 'acct-1',
    title: 'Quiet Villa',
    type: 'Villa',
    is_published: true,
    status: 'Available',
    price: 100,
    images: [],
  }),
  cachedFetchShowcaseData: async () => ({
    settings: null,
    accountName: 'Acme Realty',
    properties: [],
    underContract: [],
    agents: [],
    profiles: [],
  }),
}));

import PropertyPage from './page';

const open = (params: Record<string, string> = {}) =>
  PropertyPage({
    params: Promise.resolve({ slug: `quiet-villa-${ID}` }),
    searchParams: Promise.resolve({ g: 'grant-token', ...params }),
  });

beforeEach(() => {
  state.cookies = {};
  state.views = 0;
});

describe('[INB-075] share grant on the direct property page', () => {
  it('leaves out a member on the first open and on the reload without markers', async () => {
    await open({ internal: '1', member: mintMemberViewToken('acct-1') });
    state.cookies[grantMemberCookie('grant-1')] =
      mintGrantMemberSession('grant-1');
    await open();
    expect(state.views).toBe(0);
  });

  it('counts everyone else, whatever marker they add', async () => {
    await open();
    await open({ internal: '1', member: mintMemberViewToken('acct-2') });
    expect(state.views).toBe(2);
  });
});
