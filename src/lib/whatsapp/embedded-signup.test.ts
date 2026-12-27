import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  embeddedSignupCredentials,
  exchangeSignupCode,
  generateTwoStepPin,
  isEmbeddedSignupEnabled,
} from './embedded-signup';

const credentials = { appId: '123456', appSecret: 'app-secret' };

describe('[WAN-008] Embedded Signup server helpers', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('is off unless the flag is exactly "true"', () => {
    vi.stubEnv('WHATSAPP_ESU_ENABLED', '');
    expect(isEmbeddedSignupEnabled()).toBe(false);
    vi.stubEnv('WHATSAPP_ESU_ENABLED', '1');
    expect(isEmbeddedSignupEnabled()).toBe(false);
    vi.stubEnv('WHATSAPP_ESU_ENABLED', 'true');
    expect(isEmbeddedSignupEnabled()).toBe(true);
  });

  it('uses the webhook app secret with the public app id', () => {
    vi.stubEnv('NEXT_PUBLIC_WHATSAPP_ESU_APP_ID', ' 123456 ');
    vi.stubEnv('META_APP_SECRET', 'app-secret');
    expect(embeddedSignupCredentials()).toEqual(credentials);
    vi.stubEnv('NEXT_PUBLIC_WHATSAPP_ESU_APP_ID', 'not-an-id');
    expect(embeddedSignupCredentials()).toBeNull();
    vi.stubEnv('NEXT_PUBLIC_WHATSAPP_ESU_APP_ID', '');
    expect(embeddedSignupCredentials()).toBeNull();
  });

  it('always generates a six-digit PIN', () => {
    for (let i = 0; i < 500; i += 1) {
      expect(generateTwoStepPin()).toMatch(/^\d{6}$/);
    }
  });

  it('exchanges the code for a business token without a redirect uri', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ access_token: 'biz-token', token_type: 'bearer' })
    );
    const token = await exchangeSignupCode({ code: 'the-code', credentials });
    expect(token).toEqual({ accessToken: 'biz-token', expiresAt: null });

    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.origin + url.pathname).toMatch(
      /^https:\/\/graph\.facebook\.com\/v[\d.]+\/oauth\/access_token$/
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: '123456',
      client_secret: 'app-secret',
      code: 'the-code',
    });
  });

  it('records an expiry only when Meta returns one', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ access_token: 'biz-token', expires_in: 3600 })
    );
    const token = await exchangeSignupCode({
      code: 'the-code',
      credentials,
      now: Date.parse('2026-12-22T00:00:00.000Z'),
    });
    expect(token.expiresAt).toBe('2026-12-22T01:00:00.000Z');
  });

  it('throws Meta’s message, never the secret, when the code is refused', async () => {
    fetchMock.mockResolvedValue(
      Response.json(
        {
          error: { message: 'This authorization code has expired.', code: 100 },
        },
        { status: 400 }
      )
    );
    const failure = await exchangeSignupCode({
      code: 'the-code',
      credentials,
    }).catch((err: Error) => err);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe(
      '[Error 100] This authorization code has expired.'
    );
    expect((failure as Error).message).not.toContain('app-secret');
  });

  it('throws when Meta answers 200 without a token', async () => {
    fetchMock.mockResolvedValue(Response.json({ token_type: 'bearer' }));
    await expect(
      exchangeSignupCode({ code: 'the-code', credentials })
    ).rejects.toThrow('Meta API error: 200');
  });
});
