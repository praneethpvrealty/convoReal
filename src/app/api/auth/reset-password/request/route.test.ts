import { inspect } from 'node:util';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const EMAIL = 'member@example.com';

const { sendTransactionalEmail, lookup, lookedUp, email, deferred } =
  vi.hoisted(() => ({
    lookedUp: [] as string[],
    email: { configured: true },
    deferred: [] as (() => Promise<void>)[],
    sendTransactionalEmail: vi.fn(),
    lookup: { error: null as { message: string } | null },
  }));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (task: () => Promise<void>) => deferred.push(task),
}));
vi.mock('@/lib/email', () => ({
  sendTransactionalEmail,
  isEmailConfigured: () => email.configured,
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    rpc: async (_name: string, args: { p_email: string }) => {
      lookedUp.push(args.p_email);
      const asTheDatabaseReadsIt = args.p_email
        .replace(/^ +| +$/g, '')
        .replace(/[A-Z]/g, (letter) => letter.toLowerCase());
      return {
        data:
          asTheDatabaseReadsIt === EMAIL
            ? [{ user_id: 'user-1', state: 'state-1', email: EMAIL }]
            : [],
        error: lookup.error,
      };
    },
  }),
}));

import { __resetRateLimitForTests } from '@/lib/rate-limit';
import { POST } from './route';

const METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const;
const EVERYTHING = {
  depth: null,
  maxStringLength: null,
  maxArrayLength: null,
};
let logged: string;

const answer = (address = EMAIL, ip = '10.0.0.1') =>
  POST(
    new Request('https://www.example.com/api/auth/reset-password/request', {
      method: 'POST',
      headers: { 'x-forwarded-for': ip },
      body: JSON.stringify({ email: address }),
    })
  );

const request = async (address?: string, ip?: string) => {
  const res = await answer(address, ip);
  for (const task of deferred.splice(0)) await task();
  return res;
};

const emailedLink = () =>
  /href="([^"]+\/reset-password#token=[^"]+)"/.exec(
    sendTransactionalEmail.mock.calls[0][0].html
  )![1];

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-secret');
  vi.stubEnv('REDIS_URL', '');
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', '');
  __resetRateLimitForTests();
  lookup.error = null;
  email.configured = true;
  deferred.length = 0;
  lookedUp.length = 0;
  sendTransactionalEmail.mockReset();
  logged = '';
  for (const method of METHODS) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      logged += `${args.map((arg) => inspect(arg, EVERYTHING)).join(' ')}\n`;
    });
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const expectNothingSecretLogged = () => {
  const link = emailedLink();
  expect(logged).not.toContain(EMAIL);
  expect(logged).not.toContain(link);
  expect(logged).not.toContain(link.split('#token=')[1]);
};

describe('[ACC-046] POST /api/auth/reset-password/request', () => {
  it.each(['production', 'test', 'development'])(
    'in %s, logs neither the link nor the address when sending fails',
    async (environment) => {
      vi.stubEnv('NODE_ENV', environment);
      sendTransactionalEmail.mockResolvedValue({
        success: false,
        error: `Resend refused ${EMAIL}`,
      });

      await request();

      expect(logged).toContain('Reset email was not sent');
      expectNothingSecretLogged();
    }
  );

  it('logs nothing when the email goes out', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    sendTransactionalEmail.mockResolvedValue({ success: true });

    const res = await request();

    expect(await res.json()).toEqual({ success: true });
    expect(sendTransactionalEmail.mock.calls[0][0].to).toBe(EMAIL);
    expect(logged).toBe('');
  });

  it('prints the link on a local dev server that has no email service', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    email.configured = false;

    expect(await (await request()).json()).toEqual({ success: true });
    expect(logged).toMatch(/Reset link: \S+\/reset-password#token=\S+/);
    expect(logged).not.toContain(EMAIL);
    expect(sendTransactionalEmail).not.toHaveBeenCalled();
  });

  it.each(['production', 'test', ''])(
    'never prints the link when NODE_ENV is %j, even if the email service goes missing after the answer',
    async (environment) => {
      vi.stubEnv('NODE_ENV', environment);
      sendTransactionalEmail.mockResolvedValue({
        success: false,
        error: 'Email service not configured',
      });

      expect((await answer()).status).toBe(200);
      email.configured = false;
      await deferred[0]();

      expect(logged).toContain('Reset email was not sent');
      expectNothingSecretLogged();
    }
  );

  it('keeps the token out of the part of the link a browser sends to a server', async () => {
    sendTransactionalEmail.mockResolvedValue({ success: true });
    await request();
    const { pathname, search, hash } = new URL(emailedLink());
    expect({ pathname, search }).toEqual({
      pathname: '/reset-password',
      search: '',
    });
    expect(hash).toMatch(/^#token=[\w-]{80,}$/);
  });

  it('writes no part of an unreadable request to the log', async () => {
    const res = await POST(
      new Request('http://localhost/api/auth/reset-password/request', {
        method: 'POST',
        body: EMAIL,
      })
    );
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json()) + logged).not.toContain('member');
  });

  it('answers an unknown address like a known one and logs nothing', async () => {
    const res = await request('nobody@example.com');
    expect(await res.json()).toEqual({ success: true });
    expect(sendTransactionalEmail).not.toHaveBeenCalled();
    expect(logged).toBe('');
  });
});

describe('[ACC-047] how often a password reset can be asked for', () => {
  beforeEach(() => {
    sendTransactionalEmail.mockResolvedValue({ success: true });
  });

  it('sends three emails an hour to one address, from wherever they are asked for', async () => {
    const statuses = [];
    for (const [index, email] of [
      EMAIL,
      EMAIL.toUpperCase(),
      ` ${EMAIL} `,
      EMAIL,
    ].entries()) {
      statuses.push((await request(email, `10.0.0.${index}`)).status);
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(3);
  });

  it('limits an address without a login in the same way', async () => {
    const statuses = [];
    for (let i = 0; i < 4; i += 1) {
      statuses.push((await request('nobody@example.com')).status);
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  it('limits one caller who tries many addresses', async () => {
    for (let i = 0; i < 20; i += 1) {
      expect((await request(`person${i}@example.com`)).status).toBe(200);
    }
    expect((await request()).status).toBe(429);
    expect((await request(EMAIL, '10.0.0.2')).status).toBe(200);
  });

  it('does not say the email was sent when the login cannot be looked up', async () => {
    lookup.error = { message: 'db down' };
    expect((await request()).status).toBe(500);
    expect(sendTransactionalEmail).not.toHaveBeenCalled();
  });
});

describe('[ACC-047] what the answer says about who has a login', () => {
  const UNKNOWN = 'nobody@example.com';
  const seen = async (address: string) => {
    __resetRateLimitForTests();
    const res = await answer(address);
    return {
      status: res.status,
      headers: [...res.headers].filter(([name]) => name !== 'date'),
      body: await res.text(),
    };
  };

  it.each([
    ['is sent', async () => ({ success: true })],
    ['is refused', async () => ({ success: false, error: 'Resend is down' })],
    [
      'throws',
      async () => {
        throw new Error('socket closed');
      },
    ],
    ['never finishes', () => new Promise(() => {})],
  ])('is the same with and without one when the email %s', async (_, send) => {
    sendTransactionalEmail.mockImplementation(send);
    const known = await seen(EMAIL);
    expect(known).toEqual(await seen(UNKNOWN));
    expect(known.status).toBe(200);
    expect(deferred).toHaveLength(1);
  });

  it('is given before anything is sent', async () => {
    sendTransactionalEmail.mockResolvedValue({ success: true });
    await answer();
    expect(sendTransactionalEmail).not.toHaveBeenCalled();
    await deferred[0]();
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(1);
  });

  it.each(['no email service', 'a failed lookup'])(
    'is the same error for both with %s',
    async (problem) => {
      if (problem === 'no email service') email.configured = false;
      else lookup.error = { message: 'db down' };
      const known = await seen(EMAIL);
      expect(known).toEqual(await seen(UNKNOWN));
      expect(known.status).toBeGreaterThanOrEqual(500);
      expect(known.body).not.toContain('db down');
      expect(deferred).toEqual([]);
    }
  );

  it('survives a send that throws, without logging the reason', async () => {
    sendTransactionalEmail.mockRejectedValue(new Error(`no route to ${EMAIL}`));
    expect((await request()).status).toBe(200);
    expect(logged).toContain('Reset email was not sent');
    expect(logged).not.toContain(EMAIL);
  });
});

describe('[ACC-047] what the typed address decides', () => {
  it.each([
    ['nothing', {}],
    ['null', { email: null }],
    ['an empty address', { email: '' }],
    ['only spaces', { email: ' \u00a0 ' }],
    ['a list', { email: [EMAIL] }],
    ['an object', { email: { toString: EMAIL } }],
    ['true', { email: true }],
  ])('refuses %s without a lookup or an email', async (_, body) => {
    lookup.error = { message: 'a lookup would answer 500' };
    const res = await POST(
      new Request('http://localhost/api/auth/reset-password/request', {
        method: 'POST',
        body: JSON.stringify(body),
      })
    );
    expect(res.status).toBe(400);
    expect(deferred).toEqual([]);
  });

  it('never gets past the limits, however it is written', async () => {
    sendTransactionalEmail.mockResolvedValue({ success: true });
    const sameLogin = [
      EMAIL,
      EMAIL.toUpperCase(),
      ` ${EMAIL}`,
      `${EMAIL}\n`,
      `\t${EMAIL}\u00a0`,
      `\ufeffMember@Example.com\u2028`,
      'mEmBeR@eXaMpLe.CoM',
    ];
    for (const [index, address] of sameLogin.entries()) {
      const { status } = await request(address, `10.0.1.${index}`);
      expect(status).toBe(index < 3 ? 200 : 429);
    }
    expect(lookedUp).toHaveLength(3);
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(3);
  });

  it('sends nothing for a look-alike, which only spends its own limit', async () => {
    for (const address of [
      'member@example.com\u200b',
      'me\u043cber@example.com',
      '\uff4dember@example.com',
      `${EMAIL}\u0000`,
      `${EMAIL},other@example.net`,
      `${EMAIL}\nother@example.net`,
      '%',
      `member@example.co_`,
    ]) {
      expect((await request(address)).status).toBe(200);
    }
    expect(sendTransactionalEmail).not.toHaveBeenCalled();
    expect((await request()).status).toBe(200);
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(1);
  });

  it('is not looked up once the caller has used up its limit', async () => {
    for (let i = 0; i < 20; i += 1) await request(`person${i}@example.com`);
    lookedUp.length = 0;
    for (const address of [
      EMAIL,
      'x',
      '0',
      'false',
      'null',
      'x'.repeat(9_999),
    ]) {
      expect((await request(address)).status).toBe(429);
    }
    expect((await request(' ')).status).toBe(400);
    expect(lookedUp).toEqual([]);
  });

  it('is never where the link goes: that is the address on the login', async () => {
    sendTransactionalEmail.mockResolvedValue({ success: true });
    await request(EMAIL.toUpperCase());
    expect(sendTransactionalEmail.mock.calls[0][0].to).toBe(EMAIL);
  });
});

describe('[ACC-047] which site the link opens', () => {
  const linkFor = async (address: string, headers: HeadersInit = {}) => {
    sendTransactionalEmail.mockResolvedValue({ success: true });
    const res = await POST(
      new Request(`${address}/api/auth/reset-password/request`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ email: EMAIL }),
      })
    );
    expect(await res.json()).toEqual({ success: true });
    await deferred[0]();
    return emailedLink();
  };

  it.each(['https://site.example.com', ' https://site.example.com// '])(
    'is the configured one (%j), whatever host the request names',
    async (configured) => {
      vi.stubEnv('NEXT_PUBLIC_SITE_URL', configured);
      expect(
        await linkFor('https://other.example.net', {
          host: 'other.example.net',
          'x-forwarded-host': 'other.example.net',
          origin: 'https://other.example.net',
        })
      ).toMatch(/^https:\/\/site\.example\.com\/reset-password#token=[\w-]+$/);
      expect(sendTransactionalEmail.mock.calls[0][0].html).not.toContain(
        'other.example.net'
      );
    }
  );

  it.each(['', '  '])(
    'is the one asked, and never a forwarded host, when none is configured (%j)',
    async (configured) => {
      vi.stubEnv('NEXT_PUBLIC_SITE_URL', configured);
      expect(
        await linkFor('http://localhost:3000', {
          'x-forwarded-host': 'other.example.net',
        })
      ).toMatch(/^http:\/\/localhost:3000\/reset-password#token=/);
    }
  );
});
