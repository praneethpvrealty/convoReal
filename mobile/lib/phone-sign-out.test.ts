import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StateCreator } from 'zustand/vanilla';

const STORAGE_KEY = 'sb-project-auth-token';
const STORAGE_DELAY_MS = 20;
const HOUR = 3_600;

const phone = vi.hoisted(() => ({
  files: new Map<string, string>(),
  keychain: new Map<string, string>(),
  filesFail: false,
  keychainFails: false,
  keychainWriteDelayMs: 0,
}));

const native = vi.hoisted(() => {
  const slow =
    <A extends unknown[], T>(failing: () => boolean, run: (...args: A) => T) =>
    async (...args: A): Promise<T> => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (failing()) throw new Error('Could not access the device storage');
      return run(...args);
    };
  const files = () => phone.filesFail;
  const keychain = () => phone.keychainFails;
  const write = slow(keychain, (key: string, value: string) => {
    phone.keychain.set(key, value);
  });
  return {
    AsyncStorage: {
      getItem: slow(files, (key: string) => phone.files.get(key) ?? null),
      setItem: slow(files, (key: string, value: string) => {
        phone.files.set(key, value);
      }),
      removeItem: slow(files, (key: string) => {
        phone.files.delete(key);
      }),
      multiRemove: slow(files, (keys: string[]) => {
        keys.forEach((key) => phone.files.delete(key));
      }),
    },
    SecureStore: {
      getItemAsync: slow(
        keychain,
        (key: string) => phone.keychain.get(key) ?? null
      ),
      setItemAsync: async (key: string, value: string) => {
        await new Promise((resolve) =>
          setTimeout(resolve, phone.keychainWriteDelayMs)
        );
        await write(key, value);
      },
      deleteItemAsync: slow(keychain, (key: string) => {
        phone.keychain.delete(key);
      }),
    },
  };
});

vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('react-native-get-random-values', () => ({}));
vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('react', () => ({ useEffect: (run: () => void) => void run() }));
vi.mock('zustand', async () => {
  const { createStore } =
    await vi.importActual<typeof import('zustand/vanilla')>('zustand/vanilla');
  return {
    create: (init: StateCreator<unknown>) => {
      const store = createStore<unknown>(init);
      return Object.assign(
        (select: (state: unknown) => unknown) => select(store.getState()),
        store
      );
    },
  };
});
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: native.AsyncStorage,
}));
vi.mock('expo-secure-store', () => native.SecureStore);
vi.mock('expo-device', () => ({ isDevice: true }));
vi.mock('./env', () => ({
  ENV: {
    supabaseUrl: 'https://project.supabase.co',
    supabaseAnonKey: 'anon',
    apiBaseUrl: 'https://api.test',
  },
}));
vi.mock('./query', () => ({
  queryClient: { clear: vi.fn() },
  asyncStoragePersister: { removeClient: vi.fn() },
}));
vi.mock('./composer-drafts', () => ({ clearComposerDrafts: vi.fn() }));
vi.mock('./media-cache', () => ({ clearMediaCache: vi.fn() }));

const accessToken = (name: string, version = 1) =>
  [
    'header',
    Buffer.from(
      JSON.stringify({
        sub: `user-${name}`,
        session_id: `session-${name}`,
        version,
        name: 'Zoë ✓',
      })
    ).toString('base64url'),
    'signature',
  ].join('.');

const session = (name: string, expiresIn = HOUR, version = 1) => ({
  access_token: accessToken(name, version),
  refresh_token: `${name}-${version}`,
  token_type: 'bearer',
  expires_in: expiresIn,
  expires_at: Math.floor(Date.now() / 1000) + expiresIn,
  user: { id: `user-${name}` },
});

interface Request {
  path: string;
  token: string;
  signal: AbortSignal | null | undefined;
}

interface Removal {
  query: string;
  method: string | undefined;
  token: string | null;
  signal: AbortSignal | null | undefined;
}

type Answer = (path: string) => Response | Promise<Response>;

const never = () => new Promise<Response>(() => {});
const signedOut = () => new Response(null, { status: 204 });
const refused = () => new Response('{"msg":"unavailable"}', { status: 503 });

function later() {
  let answer: (response: Response) => void = () => {};
  const response = new Promise<Response>((resolve) => (answer = resolve));
  return { response, answer: (value: Response) => answer(value) };
}

async function openApp(expiresIn = HOUR) {
  const { LargeSecureStore } = await import('./secure-store');
  const first = session('first', expiresIn);
  await settle(
    new LargeSecureStore().setItem(STORAGE_KEY, JSON.stringify(first))
  );

  const requests: Request[] = [];
  const removals: Removal[] = [];
  let respond: Answer = signedOut;
  let remove: () => Response | Promise<Response> = signedOut;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const path = String(input).replace('https://project.supabase.co', '');
    if (path.startsWith('/rest/v1/notification_devices')) {
      removals.push({
        query: decodeURIComponent(path.split('?')[1]),
        method: init?.method,
        token: new Headers(init?.headers).get('Authorization'),
        signal: init?.signal,
      });
      return remove();
    }
    if (!path.startsWith('/auth/v1/')) return Response.json([]);
    requests.push({
      path: path.replace('/auth/v1', ''),
      token: String(
        new Headers(init?.headers).get('Authorization') ?? ''
      ).replace('Bearer ', ''),
      signal: init?.signal,
    });
    return respond(path.replace('/auth/v1', ''));
  });

  const { supabase } = await import('./supabase');
  const store = await import('./auth-store');
  store.useAuthStore.setState({ session: first as never });

  return {
    supabase,
    signOut: store.signOut,
    signOutSettled: store.signOutSettled,
    follow: () => store.useAuthListener(),
    ignoreLibraryStartupRead: () =>
      vi
        .spyOn(
          supabase.auth as unknown as { _emitInitialSession(): Promise<void> },
          '_emitInitialSession'
        )
        .mockResolvedValue(),
    forget: () => store.useAuthStore.setState({ session: undefined }),
    onScreen: () => {
      const { session: shown } = store.useAuthStore.getState();
      return shown === undefined ? 'splash' : (shown?.user.id ?? null);
    },
    requests,
    removals,
    answerWith: (next: Answer) => (respond = next),
    removeWith: (next: typeof remove) => (remove = next),
    registered: async (token: string) =>
      (await import('./phone-sign-out')).rememberPushToken(token),
    stored: async () => {
      const value = await settle(new LargeSecureStore().getItem(STORAGE_KEY));
      return value ? (JSON.parse(value).user.id as string) : null;
    },
  };
}

async function settle<T>(work: Promise<T>): Promise<T> {
  let done = false;
  const finished = work.finally(() => (done = true));
  finished.catch(() => undefined);
  for (let waited = 0; !done && waited < 10_000; waited += 10) {
    await vi.advanceTimersByTimeAsync(10);
  }
  if (!done) throw new Error('Still waiting after ten seconds');
  return finished;
}

describe('[ACC-026] signing out of the phone', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    phone.files.clear();
    phone.keychain.clear();
    phone.filesFail = false;
    phone.keychainFails = false;
    phone.keychainWriteDelayMs = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('asks once when Supabase revokes the session', async () => {
    const app = await openApp();

    await settle(app.signOut());

    expect(app.requests.map(({ path, token }) => [path, token])).toEqual([
      ['/logout?scope=global', accessToken('first')],
    ]);
    expect(await app.stored()).toBeNull();
  });

  it.each([401, 403, 404])(
    'asks once when Supabase answers %i because the session is gone',
    async (status) => {
      const app = await openApp();
      app.answerWith(() =>
        Response.json({ code: 'session_not_found' }, { status })
      );

      await settle(app.signOut());

      expect(app.requests).toHaveLength(1);
      expect(await app.stored()).toBeNull();
    }
  );

  it.each([
    ['refuses', refused],
    [
      'cannot be reached',
      () => Promise.reject(new TypeError('Network request failed')),
    ],
  ])('signs out this phone when Supabase %s', async (_name, answer) => {
    const app = await openApp();
    app.answerWith(answer);

    await settle(app.signOut());

    expect(app.requests.map(({ path }) => path)).toEqual([
      '/logout?scope=global',
      '/logout?scope=local',
    ]);
    expect(await app.stored()).toBeNull();
  });

  it('removes and revokes a session the keychain will not read', async () => {
    const app = await openApp();
    await vi.advanceTimersByTimeAsync(1_000);
    phone.keychainFails = true;

    await settle(app.signOut());

    expect(phone.files.has(STORAGE_KEY)).toBe(false);
    expect(app.requests.map(({ path, token }) => [path, token])).toEqual([
      ['/logout?scope=global', accessToken('first')],
    ]);
    phone.keychainFails = false;
    expect(await app.stored()).toBeNull();
  });

  it('opens on the login screen when the session cannot be read, and restores it once it can', async () => {
    const app = await openApp();
    app.forget();
    app.ignoreLibraryStartupRead();
    phone.keychainFails = true;

    app.follow();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(app.onScreen()).toBeNull();

    phone.keychainFails = false;
    app.follow();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(app.onScreen()).toBe('user-first');
  });

  it('keeps the person signed in when a later read fails', async () => {
    const app = await openApp();
    await vi.advanceTimersByTimeAsync(1_000);
    app.ignoreLibraryStartupRead();
    phone.keychainFails = true;

    app.follow();
    await vi.advanceTimersByTimeAsync(1_000);

    expect(app.onScreen()).toBe('user-first');
  });

  it('makes the session unreadable when its file cannot be deleted', async () => {
    const app = await openApp();
    await vi.advanceTimersByTimeAsync(1_000);
    phone.filesFail = true;

    await settle(app.signOut()).catch(() => undefined);

    phone.filesFail = false;
    expect(await app.stored()).toBeNull();
  });

  it('reports a session it could not remove, having still revoked it', async () => {
    const app = await openApp();
    await vi.advanceTimersByTimeAsync(1_000);
    phone.filesFail = true;
    phone.keychainFails = true;

    await expect(settle(app.signOut())).rejects.toThrow(
      'Could not access the device storage'
    );

    await app.signOutSettled();
    expect(app.requests.map(({ path }) => path)).toEqual([
      '/logout?scope=global',
    ]);
  });

  it('has removed the session if the app is closed while the revoke hangs', async () => {
    const app = await openApp();
    app.answerWith(never);

    void app.signOut();
    await vi.advanceTimersByTimeAsync(STORAGE_DELAY_MS);

    expect(phone.files.has(STORAGE_KEY)).toBe(false);
  });

  it('gives up on ending every session after two seconds, and then ends only this one', async () => {
    const app = await openApp();
    app.answerWith(never);

    void app.signOut();
    await vi.advanceTimersByTimeAsync(1_990);
    expect(app.requests.map(({ path }) => path)).toEqual([
      '/logout?scope=global',
    ]);
    expect(app.requests[0].signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(20);

    expect(app.requests[0].signal?.aborted).toBe(true);
    expect(app.requests.slice(1).map(({ path }) => path)).toEqual([
      '/logout?scope=local',
    ]);
    await settle(app.signOutSettled());
  });

  async function signInAsNext(app: Awaited<ReturnType<typeof openApp>>) {
    await settle(app.signOutSettled());
    app.answerWith((path) =>
      path.startsWith('/token?grant_type=password')
        ? Response.json(session('next'))
        : refused()
    );
    await settle(
      app.supabase.auth.signInWithPassword({
        email: 'next@example.com',
        password: 'secret',
      })
    );
    expect(await app.stored()).toBe('user-next');
  }

  it.each([
    ['succeeds', signedOut],
    ['fails', refused],
    ['says the session is gone', () => new Response('{}', { status: 403 })],
  ])(
    'keeps the next sign-in when the old revoke %s late',
    async (_name, answer) => {
      const app = await openApp();
      app.follow();
      const revoke = later();
      app.answerWith(() => revoke.response);

      void app.signOut();
      await signInAsNext(app);
      revoke.answer(answer());
      await vi.advanceTimersByTimeAsync(60_000);

      expect(await app.stored()).toBe('user-next');
      expect(app.onScreen()).toBe('user-next');
    }
  );

  it.each([
    ['succeeds', () => Response.json(session('first', HOUR, 2))],
    ['keeps failing', refused],
    [
      'is rejected',
      () =>
        Response.json(
          { code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' },
          { status: 400 }
        ),
    ],
  ])(
    'keeps the next sign-in when the old refresh %s late',
    async (_name, answer) => {
      const app = await openApp(-60);
      app.follow();
      const refresh = later();
      app.answerWith((path) =>
        path.startsWith('/token') ? refresh.response : never()
      );
      void app.supabase.auth.getSession();
      await vi.advanceTimersByTimeAsync(200);

      void app.signOut();
      await signInAsNext(app);
      refresh.answer(answer());
      await vi.advanceTimersByTimeAsync(60_000);

      expect(await app.stored()).toBe('user-next');
      expect(app.onScreen()).toBe('user-next');
      expect(app.requests.map(({ token }) => token)).not.toContain(
        accessToken('next')
      );
    }
  );

  it.each([0, 10, 20, 30, 40, 50, 60, 70, 80])(
    'stays signed out when a refresh began %i ms before',
    async (head) => {
      const app = await openApp(-60);
      app.follow();
      app.answerWith((path) =>
        path.startsWith('/token')
          ? Response.json(session('first', HOUR, 2))
          : refused()
      );
      void app.supabase.auth.getSession();
      await vi.advanceTimersByTimeAsync(head);

      void app.signOut();
      await vi.advanceTimersByTimeAsync(60_000);

      expect(await app.stored()).toBeNull();
      expect(app.onScreen()).toBeNull();
    }
  );

  it.each([20, 30, 40, 50, 60])(
    'keeps the next sign-in when a refresh that began %i ms before answers late',
    async (head) => {
      const app = await openApp(-60);
      app.follow();
      const refresh = later();
      app.answerWith((path) =>
        path.startsWith('/token') ? refresh.response : never()
      );
      void app.supabase.auth.getSession();
      await vi.advanceTimersByTimeAsync(head);

      void app.signOut();
      await signInAsNext(app);
      refresh.answer(Response.json(session('first', HOUR, 2)));
      await vi.advanceTimersByTimeAsync(60_000);

      expect(await app.stored()).toBe('user-next');
      expect(app.onScreen()).toBe('user-next');
    }
  );

  it.each([0, 20, 40, 60, 80, 100, 120])(
    'never shows a session that was being read %i ms before',
    async (head) => {
      const app = await openApp();
      app.follow();
      await vi.advanceTimersByTimeAsync(head);

      void app.signOut();

      for (let waited = 0; waited < 500; waited += 5) {
        expect(app.onScreen()).toBeNull();
        await vi.advanceTimersByTimeAsync(5);
      }
    }
  );

  it.each([10, 20, 30, 40])(
    'stays signed out when a slow profile update was being stored for %i ms',
    async (head) => {
      const app = await openApp();
      phone.keychainWriteDelayMs = 100;
      const update = later();
      app.answerWith((path) =>
        path === '/user' ? update.response : refused()
      );
      void app.supabase.auth.updateUser({ data: { name: 'Asha' } });
      await vi.advanceTimersByTimeAsync(200);
      update.answer(Response.json({ id: 'user-first' }));
      await vi.advanceTimersByTimeAsync(head);

      void app.signOut();
      await vi.advanceTimersByTimeAsync(60_000);

      expect(await app.stored()).toBeNull();
    }
  );

  it.each([0, 10, 30, 50, 2_500])(
    'stays signed out when a profile update answers %i ms after',
    async (delay) => {
      const app = await openApp();
      app.follow();
      const update = later();
      app.answerWith((path) =>
        path === '/user' ? update.response : refused()
      );
      void app.supabase.auth.updateUser({ data: { name: 'Asha' } });
      await vi.advanceTimersByTimeAsync(200);

      void app.signOut();
      await vi.advanceTimersByTimeAsync(delay);
      update.answer(Response.json({ id: 'user-first' }));
      await vi.advanceTimersByTimeAsync(60_000);

      expect(await app.stored()).toBeNull();
      expect(app.onScreen()).toBeNull();
    }
  );

  it('makes the next sign-in wait for every sign-out still running', async () => {
    const app = await openApp();
    app.answerWith(never);
    const { queryClient } = await import('./query');
    vi.mocked(queryClient.clear).mockClear();

    void app.signOut();
    void app.signOut();
    await settle(app.signOutSettled());

    expect(app.requests[0].signal?.aborted).toBe(true);
    expect(queryClient.clear).toHaveBeenCalledTimes(2);

    await signInAsNext(app);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(queryClient.clear).toHaveBeenCalledTimes(2);
    expect(await app.stored()).toBe('user-next');
  });

  it('lets the same person sign in again', async () => {
    const app = await openApp();
    app.follow();
    await settle(app.signOut());

    await signInAsNext(app);
    await settle(app.signOut());

    expect(app.requests.at(-1)?.token).toBe(accessToken('next'));
    expect(await app.stored()).toBeNull();
  });
});

describe('[ACC-026] signing out takes phones off the notification list', () => {
  const THIS_PHONE =
    'user_id=eq.user-first&expo_push_token=eq.ExponentPushToken[this]';
  const EVERY_PHONE = 'user_id=eq.user-first';

  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    phone.files.clear();
    phone.keychain.clear();
    phone.filesFail = false;
    phone.keychainFails = false;
    phone.keychainWriteDelayMs = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const openRegisteredApp = async () => {
    const app = await openApp();
    await app.registered('ExponentPushToken[this]');
    return app;
  };

  it('removes this phone, then every phone once every session has ended', async () => {
    const app = await openRegisteredApp();

    await settle(app.signOut());

    expect(app.removals.map(({ query }) => query)).toEqual([
      THIS_PHONE,
      EVERY_PHONE,
    ]);
    for (const { method, token } of app.removals) {
      expect(method).toBe('DELETE');
      expect(token).toBe(`Bearer ${accessToken('first')}`);
    }
  });

  it.each([
    ['could not end the other sessions', refused],
    [
      'had already ended this one',
      () => Response.json({ code: 'session_not_found' }, { status: 403 }),
    ],
  ])('removes only this phone when Supabase %s', async (_name, answer) => {
    const app = await openRegisteredApp();
    app.answerWith(answer);

    await settle(app.signOut());

    expect(app.removals.map(({ query }) => query)).toEqual([THIS_PHONE]);
  });

  it('still removes every phone when this one never registered', async () => {
    const app = await openApp();

    await settle(app.signOut());

    expect(app.removals.map(({ query }) => query)).toEqual([EVERY_PHONE]);
  });

  it('signs out all the same when the removal fails', async () => {
    const app = await openRegisteredApp();
    app.removeWith(() => Promise.reject(new TypeError('Network failed')));

    await settle(app.signOut());

    expect(await app.stored()).toBeNull();
  });

  it('cancels a removal that hangs before the next person can sign in', async () => {
    const app = await openRegisteredApp();
    app.removeWith(never);

    void app.signOut();
    let settled = false;
    void app.signOutSettled().then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(2_100);

    expect(settled).toBe(true);
    expect(app.removals.length).toBeGreaterThan(0);
    expect(app.removals.every(({ signal }) => signal?.aborted)).toBe(true);
  });
});
