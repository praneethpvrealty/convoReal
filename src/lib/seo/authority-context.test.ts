import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ host: 'www.convoreal.com' }));

vi.mock('next/headers', () => ({
  headers: async () => new Map([['host', state.host]]),
}));

vi.mock('@/lib/showcase/public-data', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/lib/showcase/public-data')>();
  return {
    resolveSubdomainFromHost: actual.resolveSubdomainFromHost,
    cachedResolveAccountFromSubdomain: async (label: string) =>
      label === 'acme' ? 'acct-acme' : null,
    cachedResolveShowcaseRef: async (ref: string) =>
      ref === '11111111-1111-4111-8111-111111111111'
        ? { accountId: 'acct-ref' }
        : null,
    cachedFetchFallbackAccount: async () => 'acct-default',
    cachedFetchShowcaseData: async (accountId: string) => ({
      accountName: accountId,
    }),
  };
});

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({}) }));

import { loadAuthorityContext } from './authority-context';

beforeEach(() => {
  state.host = 'www.convoreal.com';
  delete process.env.NEXT_PUBLIC_DEFAULT_ACCOUNT_ID;
});

describe('[PRP-105] advisory page workspace', () => {
  it('follows the workspace id an advisory link carries', async () => {
    const context = await loadAuthorityContext(
      Promise.resolve({ ref: '11111111-1111-4111-8111-111111111111' })
    );
    expect(context?.accountId).toBe('acct-ref');
  });

  it('follows the tenant label the wildcard Worker pins', async () => {
    const context = await loadAuthorityContext(
      Promise.resolve({ __tenant: 'Acme' })
    );
    expect(context?.accountId).toBe('acct-acme');
  });

  it('prefers the tenant host over a workspace id in the link', async () => {
    state.host = 'acme.convoreal.com';
    const context = await loadAuthorityContext(
      Promise.resolve({ ref: '11111111-1111-4111-8111-111111111111' })
    );
    expect(context?.accountId).toBe('acct-acme');
  });

  it('answers nothing for an unknown tenant label or a malformed id', async () => {
    expect(
      await loadAuthorityContext(Promise.resolve({ __tenant: 'nobody' }))
    ).toBeNull();
    expect(
      await loadAuthorityContext(Promise.resolve({ ref: 'not-a-uuid' }))
    ).toBeNull();
  });

  it('falls back to the default workspace on the main site', async () => {
    const context = await loadAuthorityContext(Promise.resolve({}));
    expect(context?.accountId).toBe('acct-default');
  });
});
