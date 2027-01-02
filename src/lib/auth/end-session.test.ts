import { AuthClient, createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  endEverySession,
  endSession,
  removeSignedOutPhones,
} from './end-session';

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

describe('[ACC-026] signing out takes phones off the notification list', () => {
  const token = [
    'header',
    Buffer.from(JSON.stringify({ sub: 'user-1' })).toString('base64url'),
    'signature',
  ].join('.');
  const revoked = async () => new Response(null, { status: 204 });
  const removals: { url: string; init: RequestInit; signedIn: boolean }[] = [];

  function signOutWith(
    respond: () => Promise<Response>,
    remove: () => Promise<Response> = revoked
  ) {
    const browser = signedInBrowser(respond);
    browser.stored.set(
      STORAGE_KEY,
      JSON.stringify({ ...session('first'), access_token: token })
    );
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      removals.push({ url, init, signedIn: browser.stored.has(STORAGE_KEY) });
      return remove();
    });
    return browser;
  }

  beforeEach(() => {
    removals.length = 0;
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('removes every phone of the login once every session has ended', async () => {
    const browser = signOutWith(revoked);

    await endSession(browser.auth);

    const sent = { url: '', method: '' };
    await createClient('https://project.supabase.co', 'anon', {
      global: {
        fetch: async (url, init) => {
          Object.assign(sent, { url: String(url), method: init?.method });
          return revoked();
        },
      },
    })
      .from('notification_devices')
      .delete()
      .eq('user_id', 'user-1');
    expect(removals).toHaveLength(1);
    expect(removals[0]).toMatchObject({
      url: sent.url,
      init: {
        method: sent.method,
        headers: { apikey: 'anon', Authorization: `Bearer ${token}` },
      },
      signedIn: true,
    });
    expect(browser.stored.size).toBe(0);
  });

  it.each([
    ['could not end the other sessions', failure(503)],
    ['had already ended this one', failure(403, 'session_not_found')],
  ])('removes nobody when Supabase %s', async (_name, respond) => {
    const browser = signOutWith(respond);

    await endSession(browser.auth);

    expect(removals).toHaveLength(0);
    expect(browser.stored.size).toBe(0);
  });

  it('still signs out when the removal fails', async () => {
    const browser = signOutWith(revoked, () =>
      Promise.reject(new TypeError('Failed to fetch'))
    );

    await endSession(browser.auth);

    expect(browser.stored.size).toBe(0);
  });

  it('stops waiting for the removal after two seconds and cancels it', async () => {
    vi.useFakeTimers();
    const browser = signOutWith(revoked, noAnswer);

    void endSession(browser.auth);
    await vi.advanceTimersByTimeAsync(2_000);

    expect(browser.stored.size).toBe(0);
    expect(removals[0].init.signal?.aborted).toBe(true);
  });

  describe('from Settings', () => {
    it('removes every phone before the browser session, once every session has ended', async () => {
      const browser = signOutWith(revoked);

      expect(await endEverySession(browser.auth)).toBeNull();

      expect(browser.requests).toEqual([
        'https://auth.test/logout?scope=global',
      ]);
      expect(removals.map(({ signedIn }) => signedIn)).toEqual([true]);
      expect(browser.stored.size).toBe(0);
    });

    it.each([
      ['a 503', failure(503)],
      ['no connection', () => Promise.reject(new TypeError('Failed'))],
    ])('reports %s and leaves everybody signed in', async (_name, respond) => {
      const browser = signOutWith(respond);

      expect(await endEverySession(browser.auth)).toMatchObject({
        message: expect.any(String),
      });

      expect(removals).toHaveLength(0);
      expect(browser.stored.has(STORAGE_KEY)).toBe(true);
    });

    it('leaves phones alone when this session was already gone', async () => {
      const browser = signOutWith(failure(403, 'session_not_found'));

      expect(await endEverySession(browser.auth)).toBeNull();

      expect(removals).toHaveLength(0);
      expect(browser.stored.size).toBe(0);
    });

    it('signs out when the removal hangs', async () => {
      vi.useFakeTimers();
      const browser = signOutWith(revoked, noAnswer);

      void endEverySession(browser.auth);
      await vi.advanceTimersByTimeAsync(2_000);

      expect(browser.stored.size).toBe(0);
    });

    it('removes phones after a password change and keeps this browser signed in', async () => {
      const browser = signOutWith(revoked);

      await removeSignedOutPhones(browser.auth);

      expect(removals).toHaveLength(1);
      expect(browser.requests).toEqual([]);
      expect(browser.stored.has(STORAGE_KEY)).toBe(true);
    });
  });
});
