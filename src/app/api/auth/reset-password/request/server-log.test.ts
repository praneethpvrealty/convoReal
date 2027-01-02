import { inspect } from 'node:util';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const EMAIL = 'member@example.com';

const { deferred } = vi.hoisted(() => ({
  deferred: [] as (() => Promise<void>)[],
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (task: () => Promise<void>) => deferred.push(task),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    rpc: async () => ({
      data: [{ user_id: 'user-1', state: 'state-1', email: EMAIL }],
      error: null,
    }),
  }),
}));

const METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const;
const EVERYTHING = {
  depth: null,
  maxStringLength: null,
  maxArrayLength: null,
};
const provider = vi.fn<typeof fetch>();
let logged: string;

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-secret');
  vi.stubEnv('REDIS_URL', '');
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://site.example.com');
  vi.stubGlobal('fetch', provider);
  provider.mockReset();
  deferred.length = 0;
  logged = '';
  for (const method of METHODS) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      logged += `${args.map((arg) => inspect(arg, EVERYTHING)).join(' ')}\n`;
    });
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const ask = async (environment: string, apiKey: string) => {
  vi.stubEnv('NODE_ENV', environment);
  vi.stubEnv('RESEND_API_KEY', apiKey);
  const { POST } = await import('./route');
  const res = await POST(
    new Request('https://site.example.com/api/auth/reset-password/request', {
      method: 'POST',
      body: JSON.stringify({ email: EMAIL }),
    })
  );
  for (const task of deferred.splice(0)) await task();
  return res.status;
};

const tokenSent = () =>
  /#token=([\w-]+)/.exec(String(provider.mock.calls[0][1]?.body))![1];

const echoing = (init?: RequestInit) => `Refused: ${String(init?.body)}`;

describe.each(['production', 'test', 'development'])(
  '[ACC-046] the server log in %s, with the real email code',
  (environment) => {
    it.each<[string, typeof fetch, string]>([
      [
        'repeats the email back in its error',
        async (_, init) =>
          Response.json(
            {
              name: 'validation_error',
              statusCode: 422,
              message: echoing(init),
            },
            { status: 422 }
          ),
        'validation_error',
      ],
      [
        'repeats the email back in a page that is not JSON',
        async (_, init) => new Response(echoing(init), { status: 502 }),
        'application_error',
      ],
      [
        'cannot be reached',
        async (_, init) => {
          throw new Error(echoing(init));
        },
        'application_error',
      ],
    ])(
      'has only the kind of failure when the provider %s',
      async (_, answer, kind) => {
        provider.mockImplementation(answer);

        expect(await ask(environment, 're_test')).toBe(200);

        expect(logged).toContain(kind);
        expect(logged).toContain('Reset email was not sent');
        expect(logged).not.toContain(tokenSent());
        expect(logged).not.toContain('token=');
        expect(logged).not.toContain(EMAIL);
      }
    );

    it('is empty when the email goes out', async () => {
      provider.mockResolvedValue(Response.json({ id: 'email-1' }));
      expect(await ask(environment, 're_test')).toBe(200);
      expect(tokenSent()).toMatch(/^[\w-]{80,}$/);
      expect(logged).toBe('');
    });
  }
);

describe('[ACC-046] the server log with no email service', () => {
  it.each(['production', 'test', ''])(
    'is empty and no link is made when NODE_ENV is %j',
    async (environment) => {
      expect(await ask(environment, '')).toBe(503);
      expect(logged).toBe('');
      expect(provider).not.toHaveBeenCalled();
    }
  );

  it('has the link, but not the address, in development only', async () => {
    expect(await ask('development', '')).toBe(200);
    expect(logged).toMatch(
      /Reset link: https:\/\/site\.example\.com\/reset-password#token=[\w-]{80,}/
    );
    expect(logged).not.toContain(EMAIL);
    expect(provider).not.toHaveBeenCalled();
  });
});
