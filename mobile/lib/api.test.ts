import { readFileSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The API client's failure handling. React Native's fetch has no default
 * timeout: a connection that is accepted and never answered leaves the
 * promise pending forever, with no rejection for a caller to react to —
 * which is how the contact importer's spinner ran indefinitely while
 * nothing was written server-side.
 *
 * api.ts reaches for Supabase, the auth store and env; all three are
 * mocked so the module loads under the plain Node runner.
 */

vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: 'token-1' } },
      }),
      refreshSession: async () => ({ data: { session: null } }),
    },
  },
}));

vi.mock('./auth-store', () => ({ signOut: async () => {} }));

vi.mock('./env', () => ({ ENV: { apiBaseUrl: 'https://api.test' } }));

/** Minimal stand-in for a fetch Response — the client reads url/status/ok/json. */
function response(init: { url?: string; status?: number; body?: unknown }) {
  const status = init.status ?? 200;
  return {
    url: init.url ?? '',
    status,
    ok: status >= 200 && status < 300,
    json: async () => init.body ?? {},
  } as unknown as Response;
}

/** Never answers; rejects like a real abort once the signal fires — or
 *  straight away when it is handed a signal that already has. */
function stallingFetch() {
  return vi.fn(
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const abort = () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        };
        if (init?.signal?.aborted) {
          abort();
          return;
        }
        init?.signal?.addEventListener('abort', abort);
      })
  );
}

async function freshClient() {
  vi.resetModules();
  return import('./api');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('apiFetch timeouts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('abandons a request that never answers', async () => {
    const fetchMock = stallingFetch();
    vi.stubGlobal('fetch', fetchMock);
    const { apiFetch, isTimeout } = await freshClient();

    const pending = apiFetch('/api/contacts', {
      method: 'POST',
      body: '{}',
    }).catch((err) => err);
    await vi.advanceTimersByTimeAsync(20_001);
    const err = await pending;

    expect(isTimeout(err)).toBe(true);
    expect((err as Error).message).toMatch(/did not respond/i);
  });

  it('[UIX-059] abandons a reply whose body never finishes', async () => {
    let signal: AbortSignal | null | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        signal = init?.signal;
        return { ...response({}), json: () => new Promise(() => {}) };
      })
    );
    const { apiFetch, isTimeout } = await freshClient();

    const pending = apiFetch('/api/properties/p1', {
      method: 'PUT',
      body: '{}',
    }).catch((err) => err);
    await vi.advanceTimersByTimeAsync(20_001);
    const err = await pending;

    expect(isTimeout(err)).toBe(true);
    expect((err as Error).message).toMatch(/check whether it went through/i);
    expect(signal?.aborted).toBe(true);
  });

  it.each([
    ['a read', 200, 'GET'],
    ['a refusal', 409, 'PUT'],
  ])(
    '[UIX-059] says to try again when %s is cut off',
    async (_what, status, method) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({
          ...response({ status }),
          json: () => new Promise(() => {}),
        }))
      );
      const { apiFetch, isTimeout } = await freshClient();

      const pending = apiFetch('/api/properties/p1', { method }).catch(
        (err) => err
      );
      await vi.advanceTimersByTimeAsync(20_001);
      const err = await pending;

      expect(isTimeout(err)).toBe(true);
      expect((err as Error).message).toMatch(/did not respond.*try again/i);
    }
  );

  it('[PRP-105] treats a POST that only reads like a GET', async () => {
    const body = JSON.stringify({ params: { near_lat: '12.34' } });
    const sent: Array<[string, RequestInit]> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        sent.push([url, init]);
        return sent.length === 1
          ? response({ url: 'https://www.api.test/x' })
          : { ...response({}), json: () => new Promise(() => {}) };
      })
    );
    const { apiFetch } = await freshClient();

    const pending = apiFetch('/api/properties/search', {
      method: 'POST',
      readOnly: true,
      body,
    }).catch((err) => err);
    await vi.advanceTimersByTimeAsync(20_001);

    expect(((await pending) as Error).message).toMatch(/did not respond/i);
    expect(sent.map(([url]) => url)).toEqual([
      'https://api.test/api/properties/search',
      'https://www.api.test/api/properties/search',
    ]);
    for (const [, init] of sent) {
      expect(init.body).toBe(body);
      expect(init).not.toHaveProperty('readOnly');
    }
  });

  it('[UIX-059] confirms a save without waiting for the reply body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ...response({}),
        json: () => new Promise(() => {}),
      }))
    );
    const { apiResponse } = await freshClient();

    const res = await apiResponse('/api/properties/p1', {
      method: 'PUT',
      body: '{}',
    });
    expect(res.ok).toBe(true);

    const editor = readFileSync(
      new URL('../app/(app)/property-edit.tsx', import.meta.url),
      'utf8'
    );
    expect(editor).toMatch(
      /await apiResponse\(`\/api\/properties\/\$\{property\.id\}`, \{\s*method: 'PUT'/
    );
  });

  it('reports a caller cancellation apart from a timeout', async () => {
    const fetchMock = stallingFetch();
    vi.stubGlobal('fetch', fetchMock);
    const { apiFetch, isCancelled, isTimeout } = await freshClient();

    const controller = new AbortController();
    const pending = apiFetch('/api/contacts', {
      method: 'POST',
      body: '{}',
      signal: controller.signal,
    }).catch((err) => err);

    // Cancelling before the request leaves the client — the case a
    // bulk import hits between items — must still register.
    controller.abort();
    await vi.advanceTimersByTimeAsync(0);
    const err = await pending;

    expect(isCancelled(err)).toBe(true);
    expect(isTimeout(err)).toBe(false);
  });

  it('leaves a request that answers in time alone', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response({ body: { id: 'contact-1' } }))
    );
    const { apiFetch } = await freshClient();

    await expect(apiFetch<{ id: string }>('/api/contacts')).resolves.toEqual({
      id: 'contact-1',
    });
  });
});

describe('apiFetch redirect handling', () => {
  it('does not replay a POST body when the origin moved', async () => {
    // The apex → www hop strips Authorization, so the client pins the
    // real origin. Re-sending the body would create the record twice if
    // the redirected hop already reached the server.
    const fetchMock = vi.fn(async () =>
      response({
        url: 'https://www.api.test/api/contacts',
        status: 201,
        body: { id: 'c1' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    const { apiFetch } = await freshClient();

    await apiFetch('/api/contacts', { method: 'POST', body: '{}' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('re-issues a GET against the resolved origin', async () => {
    const fetchMock = vi.fn(async () =>
      response({ url: 'https://www.api.test/api/contacts', body: { ok: true } })
    );
    vi.stubGlobal('fetch', fetchMock);
    const { apiFetch, apiBase } = await freshClient();

    await apiFetch('/api/contacts');

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(apiBase()).toBe('https://www.api.test');
  });
});

describe('journey event logging', () => {
  it('logs a personal WhatsApp journey event', async () => {
    const fetchMock = vi.fn(async () =>
      response({ body: { ok: true, duplicate: false, eventId: 'je-1' } })
    );
    vi.stubGlobal('fetch', fetchMock);
    const { logPersonalWhatsAppJourneySend } = await freshClient();

    await logPersonalWhatsAppJourneySend({
      itemId: 'journey-item-1',
      message: 'Hi from journey',
      source: 'mobile',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const firstCall = (fetchMock.mock.calls[0] ?? null) as unknown as
      [string, RequestInit] | undefined;
    const init = (firstCall?.[1] ?? ({} as RequestInit)) as RequestInit;
    expect(init.body).toBe(
      JSON.stringify({
        item_id: 'journey-item-1',
        message: 'Hi from journey',
        source: 'mobile',
      })
    );
    expect((init.headers as Record<string, string>)['Content-Type']).toBe(
      'application/json'
    );
  });

  it('propagates duplicate response from journey event logging', async () => {
    const fetchMock = vi.fn(async () =>
      response({ body: { ok: true, duplicate: true, eventId: null } })
    );
    vi.stubGlobal('fetch', fetchMock);
    const { logPersonalWhatsAppJourneySend } = await freshClient();

    const payload = await logPersonalWhatsAppJourneySend({
      itemId: 'journey-item-1',
      message: 'Hi from journey',
      source: 'mobile',
    });

    expect(payload).toEqual({ ok: true, duplicate: true, eventId: null });
  });
});

describe('[ACC-026] a request from a session that was signed out', () => {
  const ended = `header.${Buffer.from(
    JSON.stringify({ session_id: 'ended' })
  ).toString('base64url')}.signature`;

  it('neither signs anyone out nor is sent again when it is refused late', async () => {
    vi.resetModules();
    const { supabase } = await import('./supabase');
    vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({
      data: { session: { access_token: ended } },
    } as never);
    const refresh = vi.spyOn(supabase.auth, 'refreshSession');
    const signOut = vi.spyOn(await import('./auth-store'), 'signOut');
    const { markSessionEnded } = await import('./ended-session');
    const fetchMock = vi.fn(async () => {
      markSessionEnded(ended);
      return response({ url: 'https://api.test/api/contacts', status: 401 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { apiFetch, ApiError } = await import('./api');

    await expect(
      apiFetch('/api/contacts', { method: 'POST', body: '{}' })
    ).rejects.toBeInstanceOf(ApiError);

    expect(refresh).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
    expect(
      fetchMock.mock.calls.filter(
        ([url]: unknown[]) => String(url) === 'https://api.test/api/contacts'
      )
    ).toHaveLength(1);
  });
});
