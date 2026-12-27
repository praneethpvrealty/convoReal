import { randomInt } from 'crypto';
import { decrypt } from '@/lib/whatsapp/encryption';
import { META_API_BASE } from '@/lib/whatsapp/meta-api';

export interface EmbeddedSignupCredentials {
  appId: string;
  appSecret: string;
}

export function isEmbeddedSignupEnabled(): boolean {
  return process.env.WHATSAPP_ESU_ENABLED === 'true';
}

export function embeddedSignupCredentials(): EmbeddedSignupCredentials | null {
  const appId = process.env.NEXT_PUBLIC_WHATSAPP_ESU_APP_ID?.trim();
  const appSecret = process.env.META_APP_SECRET;
  if (!appId || !/^\d+$/.test(appId) || !appSecret) return null;
  return { appId, appSecret };
}

export function generateTwoStepPin(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export function twoStepPinFor(
  encrypted: unknown,
  phoneNumberId: string
): string | null {
  if (typeof encrypted !== 'string' || !encrypted) return null;
  try {
    const [boundTo, pin] = decrypt(encrypted).split(':');
    return boundTo === phoneNumberId && /^\d{6}$/.test(pin ?? '') ? pin : null;
  } catch {
    return null;
  }
}

export interface SignupToken {
  accessToken: string;
  expiresAt: string | null;
}

export async function exchangeSignupCode(args: {
  code: string;
  credentials: EmbeddedSignupCredentials;
  now?: number;
}): Promise<SignupToken> {
  const url = new URL(`${META_API_BASE}/oauth/access_token`);
  url.searchParams.set('client_id', args.credentials.appId);
  url.searchParams.set('client_secret', args.credentials.appSecret);
  url.searchParams.set('code', args.code);

  const response = await fetch(url.toString());
  let data: {
    access_token?: unknown;
    expires_in?: unknown;
    error?: { message?: string; code?: number };
  } = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }

  if (!response.ok || typeof data.access_token !== 'string') {
    const detail = data.error?.message ?? `Meta API error: ${response.status}`;
    throw new Error(
      data.error?.code ? `[Error ${data.error.code}] ${detail}` : detail
    );
  }

  const expiresIn =
    typeof data.expires_in === 'number' && data.expires_in > 0
      ? data.expires_in
      : null;
  return {
    accessToken: data.access_token,
    expiresAt: expiresIn
      ? new Date((args.now ?? Date.now()) + expiresIn * 1000).toISOString()
      : null,
  };
}
