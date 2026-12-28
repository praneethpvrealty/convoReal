import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FOREIGN_APP_ERROR,
  UNKNOWN_APP_ERROR,
  identifyTokenApp,
  tokenAppProblem,
} from './token-app';

function meta(status: number, body: unknown) {
  const fetchMock = vi.fn<
    (url: string, init?: RequestInit) => Promise<Response>
  >(async () => Response.json(body, { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const WRONG_SECRET = {
  error: {
    message: 'Invalid appsecret_proof provided in the API argument',
    type: 'GraphMethodException',
    code: 100,
  },
};

describe('[WAN-010] which Meta app an access token belongs to', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('asks Meta with a proof made from the secret that signs our webhooks', async () => {
    vi.stubEnv('META_APP_SECRET', 'our-secret');
    const fetchMock = meta(200, { id: '777' });

    expect(await identifyTokenApp('tok')).toEqual({
      owner: 'ours',
      appId: '777',
    });

    const [url, init] = fetchMock.mock.calls[0];
    const asked = new URL(url);
    expect(asked.pathname).toMatch(/\/app$/);
    expect(asked.searchParams.get('appsecret_proof')).toBe(
      createHmac('sha256', 'our-secret').update('tok').digest('hex')
    );
    expect(url).not.toContain('our-secret');
    expect(url).not.toContain('tok&');
    expect(init?.headers).toEqual({ Authorization: 'Bearer tok' });
    expect(await tokenAppProblem('tok')).toBeNull();
  });

  it('calls a token foreign when Meta refuses the proof', async () => {
    meta(400, WRONG_SECRET);
    expect(await identifyTokenApp('tok')).toEqual({ owner: 'foreign' });
    expect(await tokenAppProblem('tok')).toEqual({
      error: FOREIGN_APP_ERROR,
      status: 400,
    });
  });

  it.each([
    ['another Meta error', () => meta(500, { error: { message: 'Oops' } })],
    ['an answer without an app id', () => meta(200, {})],
    [
      'a network failure',
      () =>
        vi.stubGlobal(
          'fetch',
          vi.fn(async () => {
            throw new Error('offline');
          })
        ),
    ],
  ])('never guesses after %s', async (_name, arrange) => {
    arrange();
    expect(await identifyTokenApp('tok')).toEqual({ owner: 'unknown' });
    expect(await tokenAppProblem('tok')).toEqual({
      error: UNKNOWN_APP_ERROR,
      status: 502,
    });
  });

  it('is unknown, without asking Meta, when the server has no app secret', async () => {
    vi.stubEnv('META_APP_SECRET', '');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchMock = meta(200, { id: '777' });
    expect(await identifyTokenApp('tok')).toEqual({ owner: 'unknown' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
