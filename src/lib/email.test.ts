import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const fetchMock = vi.fn();

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('RESEND_API_KEY', 're_test');
  vi.stubEnv('RESEND_FROM_EMAIL', 'noreply@convoreal.com');
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('sends the reply address and the attachment to Resend', async () => {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ id: 'email-1' }), { status: 200 })
  );
  const { sendTransactionalEmail } = await import('./email');

  const result = await sendTransactionalEmail({
    to: 'buyer@example.com',
    subject: 'Invoice',
    html: '<p>Hi</p>',
    text: 'Hi',
    replyTo: 'agent@example.com',
    attachments: [
      { filename: 'invoice.pdf', content: Buffer.from('%PDF-1.7') },
    ],
  });

  expect(result).toEqual({ success: true, messageId: 'email-1' });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('https://api.resend.com/emails');
  const body = JSON.parse(init.body);
  expect(body).toMatchObject({
    to: 'buyer@example.com',
    subject: 'Invoice',
    html: '<p>Hi</p>',
    text: 'Hi',
    reply_to: 'agent@example.com',
    attachments: [{ filename: 'invoice.pdf' }],
  });
  const content = body.attachments[0].content;
  const bytes =
    typeof content === 'string'
      ? Buffer.from(content, 'base64')
      : Buffer.from(content);
  expect(bytes.toString()).toBe('%PDF-1.7');
});

it('reports the reason when Resend refuses an email', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fetchMock.mockResolvedValue(
    new Response(
      JSON.stringify({
        name: 'validation_error',
        message: 'Domain not verified',
        statusCode: 403,
      }),
      { status: 403 }
    )
  );
  const { sendTransactionalEmail } = await import('./email');

  expect(
    await sendTransactionalEmail({
      to: 'buyer@example.com',
      subject: 'Hi',
      html: '<p>Hi</p>',
    })
  ).toEqual({ success: false, error: 'Domain not verified' });
});

it('[ACC-046] keeps the reason out of the log, whether Resend refuses or the send throws', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { sendTransactionalEmail } = await import('./email');
  const send = (html: string) =>
    sendTransactionalEmail({ to: 'buyer@example.com', subject: 'Hi', html });

  fetchMock.mockResolvedValue(
    Response.json(
      {
        name: 'validation_error',
        message: 'buyer@example.com is not a test address',
        statusCode: 403,
      },
      { status: 403 }
    )
  );
  expect((await send('<p>Hi</p>')).error).toContain('buyer@example.com');
  expect(log.mock.calls).toEqual([
    ['[Email] Resend error:', 'validation_error', 403],
  ]);

  log.mockClear();
  const { Resend } = await import('resend');
  vi.spyOn(Resend.prototype, 'post').mockRejectedValue(
    new TypeError('no route for buyer@example.com')
  );
  expect((await send('<p>Hi</p>')).error).toContain('buyer@example.com');
  expect(log.mock.calls).toEqual([['[Email] Send failed:', 'TypeError']]);
});
