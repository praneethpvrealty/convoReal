import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const EMAIL = 'member@example.com';

const { sendTransactionalEmail } = vi.hoisted(() => ({
  sendTransactionalEmail: vi.fn(),
}));

vi.mock('@/lib/email', () => ({ sendTransactionalEmail }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    auth: {
      admin: {
        listUsers: async () => ({
          data: { users: [{ id: 'user-1', email: EMAIL }] },
          error: null,
        }),
      },
    },
  }),
}));

import { POST } from './route';

const METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const;
let logged: string;

const request = (email = EMAIL) =>
  POST(
    new Request('https://www.example.com/api/auth/reset-password/request', {
      method: 'POST',
      body: JSON.stringify({ email }),
    })
  );

const emailedLink = () =>
  /href="([^"]+\/reset-password\?token=[^"]+)"/.exec(
    sendTransactionalEmail.mock.calls[0][0].html
  )![1];

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-secret');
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

      await request();

      expect(logged).toContain('Reset email was not sent');
      expectNothingSecretLogged();
    }
  );

  it.each([
    { success: true },
    { success: false, error: 'Resend is down' },
    { success: false, error: 'Email service not configured' },
  ])(
    'answers a known address like an unknown one when sending gives %j',
    async (sent) => {
      vi.stubEnv('NODE_ENV', 'production');
      sendTransactionalEmail.mockResolvedValue(sent);

      const known = await request();
      const unknown = await request('nobody@example.com');

      expect(sendTransactionalEmail).toHaveBeenCalledTimes(1);
      expect(known.status).toBe(unknown.status);
      expect(await known.text()).toBe(await unknown.text());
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

  it('sends and logs nothing for an unknown address', async () => {
    const res = await request('nobody@example.com');
    expect(await res.json()).toEqual({ success: true });
    expect(sendTransactionalEmail).not.toHaveBeenCalled();
    expect(logged).toBe('');
  });
});
