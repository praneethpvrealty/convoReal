import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const EMAIL = 'member@example.com';

const { sendTransactionalEmail, lookup } = vi.hoisted(() => ({
  sendTransactionalEmail: vi.fn(),
  lookup: { error: null as { message: string } | null },
}));

vi.mock('@/lib/email', () => ({ sendTransactionalEmail }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    rpc: async (_name: string, args: { p_email: string }) => ({
      data:
        args.p_email.toLowerCase() === EMAIL
          ? [{ user_id: 'user-1', state: 'state-1' }]
          : [],
      error: lookup.error,
    }),
  }),
}));

import { __resetRateLimitForTests } from '@/lib/rate-limit';
import { POST } from './route';

const METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const;
let logged: string;

const request = (email = EMAIL, ip = '10.0.0.1') =>
  POST(
    new Request('https://www.example.com/api/auth/reset-password/request', {
      method: 'POST',
      headers: { 'x-forwarded-for': ip },
      body: JSON.stringify({ email }),
    })
  );

const emailedLink = () =>
  /href="([^"]+\/reset-password\?token=[^"]+)"/.exec(
    sendTransactionalEmail.mock.calls[0][0].html
  )![1];

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-secret');
  vi.stubEnv('REDIS_URL', '');
  __resetRateLimitForTests();
  lookup.error = null;
  sendTransactionalEmail.mockReset();
  logged = '';
  for (const method of METHODS) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      logged += `${args.map(String).join(' ')}\n`;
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
  expect(logged).not.toContain(new URL(link).searchParams.get('token'));
};

describe('[ACC-046] POST /api/auth/reset-password/request', () => {
  it.each([
    ['production', 'Resend is down'],
    ['production', 'Email service not configured'],
    ['test', 'Email service not configured'],
    ['development', 'Resend is down'],
  ])(
    'in %s, logs neither the link nor the address when sending fails with "%s"',
    async (environment, error) => {
      vi.stubEnv('NODE_ENV', environment);
      sendTransactionalEmail.mockResolvedValue({ success: false, error });

      const res = await request();

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error });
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
    sendTransactionalEmail.mockResolvedValue({
      success: false,
      error: 'Email service not configured',
    });

    expect((await request()).status).toBe(200);
    expect(logged).toContain(emailedLink());
    expect(logged).not.toContain(EMAIL);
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
