import { createRequire } from 'node:module';

import { BRANDING } from '@shared/config/branding';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  openURL: vi.fn(),
  warn: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock('expo-linking', () => ({ openURL: state.openURL }));
vi.mock('./haptics', () => ({ haptic: { tap: vi.fn(), warn: state.warn } }));
vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: 'synthetic' } },
      }),
      refreshSession: async () => ({ data: { session: null } }),
    },
  },
}));
vi.mock('./auth-store', () => ({ signOut: async () => {} }));
vi.mock('./env', () => ({ ENV: { apiBaseUrl: 'https://api.test' } }));

import { useAppDialogStore } from './app-dialog-store';
import { chatLinkDomain, openChatLink } from './open-link';

const OWN = 'https://acme.convoreal.com/?property_id=P1&v=synthetic-contact';
const ISSUED = 'https://acme.convoreal.com/?property_id=P1&internal=1&member=t';
const dialogs = () => useAppDialogStore.getState().queue;
const reply = (status: number, body: unknown) =>
  state.fetch.mockResolvedValue({
    url: '',
    status,
    ok: status < 300,
    json: async () => body,
  });

beforeEach(() => {
  for (const mock of [state.openURL, state.warn, state.fetch]) mock.mockReset();
  useAppDialogStore.setState({ queue: [] });
  vi.stubGlobal('fetch', state.fetch);
});

afterEach(() => vi.unstubAllGlobals());

describe('chat link domain [INB-074]', () => {
  it('cannot come from the bundle: Expo leaves NEXT_PUBLIC_ names unset', () => {
    const load = createRequire(
      createRequire(import.meta.url).resolve('babel-preset-expo')
    );
    const { expoInlineEnvVars } = load('./plugins/inline-env-vars');
    vi.stubEnv('NEXT_PUBLIC_BASE_DOMAIN', 'example.in');
    vi.stubEnv('EXPO_PUBLIC_BASE_DOMAIN', 'example.in');
    try {
      const { code } = load('@babel/core').transformSync(
        'a = process.env.NEXT_PUBLIC_BASE_DOMAIN; b = process.env.EXPO_PUBLIC_BASE_DOMAIN;',
        {
          babelrc: false,
          configFile: false,
          filename: 'synthetic.js',
          caller: { name: 'metro', isDev: false },
          plugins: [expoInlineEnvVars],
        }
      );
      expect(code).toContain('a = process.env.NEXT_PUBLIC_BASE_DOMAIN');
      expect(code).toContain('b = "example.in"');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('is the one the server reports, or the default before it has', () => {
    expect(
      chatLinkDomain({ branding: { name: 'X', base_domain: 'example.in' } })
    ).toBe('example.in');
    expect(chatLinkDomain({ branding: { name: 'X' } })).toBe(
      BRANDING.baseDomain
    );
    expect(chatLinkDomain(undefined)).toBe(BRANDING.baseDomain);
  });
});

describe('openChatLink [INB-074]', () => {
  it("opens the member's copy of our link, on whatever domain we run", async () => {
    reply(200, { data: { url: ISSUED } });
    await openChatLink(OWN, 'convoreal.com');
    await openChatLink('https://acme.example.in/?v=synthetic', 'example.in');
    expect(state.fetch.mock.calls.map(([url]) => url)).toEqual([
      `https://api.test/api/inbox/open-link?url=${encodeURIComponent(OWN)}&format=json`,
      `https://api.test/api/inbox/open-link?url=${encodeURIComponent('https://acme.example.in/?v=synthetic')}&format=json`,
    ]);
    expect(state.openURL.mock.calls).toEqual([[ISSUED], [ISSUED]]);
  });

  it('opens another site as written, without asking the server', async () => {
    await openChatLink('https://maps.app.goo.gl/x_y', 'convoreal.com');
    expect(state.fetch).not.toHaveBeenCalled();
    expect(state.openURL.mock.calls).toEqual([['https://maps.app.goo.gl/x_y']]);
  });

  it('opens the link as written when the server says it is not ours', async () => {
    reply(400, { error: 'Invalid link', code: 'NOT_OWN_LINK' });
    await openChatLink(OWN, 'convoreal.com');
    expect(state.openURL.mock.calls).toEqual([[OWN]]);
    expect(dialogs()).toEqual([]);
  });

  it.each([
    ['a refusal that does not say so', 400, { error: 'Bad request' }],
    ['an ended session', 401, { error: 'Unauthorized' }],
    ['a server without the route', 404, null],
    ['a server error', 500, { error: 'Something went wrong' }],
  ])('never opens the contact link after %s, and says so', async (_, s, b) => {
    reply(s, b);
    await openChatLink(OWN, 'convoreal.com');
    expect(state.openURL).not.toHaveBeenCalled();
    expect(state.warn).toHaveBeenCalled();
    expect(dialogs()).toMatchObject([{ title: 'Could not open the link' }]);
  });

  it('never opens the contact link offline, and says so', async () => {
    state.fetch.mockRejectedValue(new TypeError('Network request failed'));
    await openChatLink(OWN, 'convoreal.com');
    expect(state.openURL).not.toHaveBeenCalled();
    expect(dialogs()[0].message).toMatch(/check your connection/);
  });

  it('says so when the phone cannot open the link', async () => {
    state.openURL.mockRejectedValue(new Error('No app can open this link'));
    await openChatLink('https://maps.app.goo.gl/x', 'convoreal.com');
    expect(dialogs()).toHaveLength(1);
  });
});
