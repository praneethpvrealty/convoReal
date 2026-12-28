import { AuthClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { endSession } from './end-session';

const STORAGE_KEY = 'sb-test-auth-token';
const HOUR = 3600;

const failure = (status: number, code?: string) => async () =>
  new Response(JSON.stringify({ msg: 'refused', error_code: code }), {
    status,
  });

const noAnswer = () => new Promise<Response>(() => {});

const session = (name: string, expiresIn = HOUR) => ({
  access_token: `${name}.payload.signature`,
  refresh_token: name,
  token_type: 'bearer',
  expires_in: expiresIn,
  expires_at: Math.floor(Date.now() / 1000) + expiresIn,
  user: { id: 'user-1' },
});

const passThroughLock = async <R>(
  _name: string,
  _timeout: number,
  run: () => Promise<R>
) => run();

interface BrowserOptions {
  expiresIn?: number;
  lock?: typeof passThroughLock;
  writeDelayMs?: number;
}

function signedInBrowser(
  respond: () => Promise<Response>,
  { expiresIn = HOUR, lock, writeDelayMs }: BrowserOptions = {}
) {
  const stored = new Map<string, string>([
    [STORAGE_KEY, JSON.stringify(session('first', expiresIn))],
  ]);
  const requests: string[] = [];
  const events: string[] = [];
  const writes: string[] = [];
  const auth = new AuthClient({
    url: 'https://auth.test',
    storageKey: STORAGE_KEY,
    autoRefreshToken: false,
    detectSessionInUrl: false,
    lock,
    storage: {
      getItem: (key) => stored.get(key) ?? null,
      setItem: async (key, value) => {
        writes.push(key);
        if (writeDelayMs) {
          await new Promise((resolve) => setTimeout(resolve, writeDelayMs));
        }
        stored.set(key, value);
      },
      removeItem: (key) => void stored.delete(key),
    },
    fetch: async (input) => {
      requests.push(String(input));
      return respond();
    },
  });
  auth.onAuthStateChange((event) => void events.push(event));
  return { auth, stored, requests, events, writes };
}

describe('[ACC-026] signing out ends the session on this device even when Supabase cannot revoke it', () => {
  it.each([
    ['a 500', failure(500)],
    ['a 503', failure(503)],
    ['a rate limit', failure(429)],
    [
      'no connection',
      async () => {
        throw new TypeError('Failed to fetch');
      },
    ],
  ])('removes the stored session after %s', async (_name, respond) => {
    const browser = signedInBrowser(respond);

    await endSession(browser.auth);

    expect(browser.stored.has(STORAGE_KEY)).toBe(false);
    expect(browser.events).toContain('SIGNED_OUT');
    expect((await browser.auth.getSession()).data.session).toBeNull();
    expect(browser.requests[0]).toBe('https://auth.test/logout?scope=global');
  });

  it.each([
    ['revoked', async () => new Response(null, { status: 204 })],
    ['already gone', failure(403, 'session_not_found')],
  ])('asks once when the session is %s', async (_name, respond) => {
    const browser = signedInBrowser(respond);

    await endSession(browser.auth);

    expect(browser.stored.has(STORAGE_KEY)).toBe(false);
    expect(browser.requests).toEqual(['https://auth.test/logout?scope=global']);
  });

  it('tries to revoke this device alone when ending every session fails', async () => {
    const browser = signedInBrowser(failure(503));

    await endSession(browser.auth);

    expect(browser.requests).toEqual([
      'https://auth.test/logout?scope=global',
      'https://auth.test/logout?scope=local',
    ]);
  });
});

describe('[ACC-026] signing out does not wait for Supabase to answer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function endWithinTwoSeconds(auth: InstanceType<typeof AuthClient>) {
    let ended = false;
    void endSession(auth).then(() => {
      ended = true;
    });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(ended).toBe(true);
  }

  it.each([
    ['the web client, which queues behind a lock', passThroughLock],
    ['the mobile client, which has none', undefined],
  ])('removes the session when the revoke hangs on %s', async (_name, lock) => {
    const browser = signedInBrowser(noAnswer, { lock });

    await endWithinTwoSeconds(browser.auth);

    expect(browser.requests).toEqual([
      'https://auth.test/logout?scope=global',
      'https://auth.test/logout?scope=local',
    ]);
    expect(browser.stored.size).toBe(0);
    expect(browser.events).toContain('SIGNED_OUT');
  });

  it.each([
    ['never answers', noAnswer],
    ['keeps failing', failure(503)],
  ])(
    'removes an expired session when its refresh %s',
    async (_name, respond) => {
      const browser = signedInBrowser(respond, {
        expiresIn: -60,
        lock: passThroughLock,
      });

      await endWithinTwoSeconds(browser.auth);

      expect(browser.stored.size).toBe(0);
      expect(browser.requests[0]).toBe(
        'https://auth.test/token?grant_type=refresh_token'
      );
    }
  );

  it('removes an expired session whose refresh has already failed', async () => {
    const browser = signedInBrowser(failure(503), {
      expiresIn: -60,
      lock: passThroughLock,
    });
    void browser.auth.getSession();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(browser.stored.has(STORAGE_KEY)).toBe(true);
    const asked = browser.requests.length;

    await endSession(browser.auth);

    expect(browser.requests).toHaveLength(asked);
    expect(browser.stored.size).toBe(0);
  });

  it('leaves the next session alone when the revoke answers late', async () => {
    const answers: ((response: Response) => void)[] = [];
    const browser = signedInBrowser(
      () => new Promise((resolve) => answers.push(resolve)),
      { lock: passThroughLock }
    );

    await endWithinTwoSeconds(browser.auth);
    browser.stored.set(STORAGE_KEY, JSON.stringify(session('next')));
    answers.forEach((answer) => answer(new Response(null, { status: 204 })));
    await vi.advanceTimersByTimeAsync(60_000);

    expect(browser.stored.get(STORAGE_KEY)).toContain('next');
    expect(browser.requests).toHaveLength(2);
  });

  it('leaves the next session alone when an old refresh answers late', async () => {
    let answer: (response: Response) => void = () => {};
    const browser = signedInBrowser(
      () => new Promise((resolve) => (answer = resolve)),
      { expiresIn: -60, lock: passThroughLock }
    );

    await endWithinTwoSeconds(browser.auth);
    browser.stored.set(STORAGE_KEY, JSON.stringify(session('next')));
    answer(Response.json(session('second')));
    await vi.advanceTimersByTimeAsync(60_000);

    expect(browser.stored.get(STORAGE_KEY)).toContain('next');
    expect(browser.requests).toHaveLength(1);
  });

  it('discards a refresh that answers after the session is gone', async () => {
    let answer: (response: Response) => void = () => {};
    const browser = signedInBrowser(
      () => new Promise((resolve) => (answer = resolve)),
      { expiresIn: -60, lock: passThroughLock }
    );

    await endWithinTwoSeconds(browser.auth);
    answer(Response.json(session('second')));
    await vi.advanceTimersByTimeAsync(60_000);

    expect(browser.writes).toEqual([]);
    expect(browser.stored.size).toBe(0);
    expect(browser.events).not.toContain('TOKEN_REFRESHED');
    expect((await browser.auth.getSession()).data.session).toBeNull();
  });

  it('undoes a refresh that was already being stored', async () => {
    const browser = signedInBrowser(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve(Response.json(session('second'))), 1_900)
        ),
      { expiresIn: -60, writeDelayMs: 500 }
    );

    await endWithinTwoSeconds(browser.auth);
    expect(browser.writes).toEqual([STORAGE_KEY]);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(browser.stored.size).toBe(0);
    expect(browser.events).not.toContain('TOKEN_REFRESHED');
  });
});
