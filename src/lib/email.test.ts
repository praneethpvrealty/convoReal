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
