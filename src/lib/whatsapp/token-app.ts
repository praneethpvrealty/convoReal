import { createHmac } from 'crypto';
import { META_API_BASE } from '@/lib/whatsapp/meta-api';

export type TokenApp =
  | { owner: 'ours'; appId: string }
  | { owner: 'foreign' }
  | { owner: 'unknown' };

export const FOREIGN_APP_ERROR =
  'This access token belongs to a different Meta app, so replies would never reach your ConvoReal inbox. Use Connect with Meta, or ask us to set it up for you.';

export const UNKNOWN_APP_ERROR =
  'Meta did not confirm which app this access token belongs to. Try again in a minute.';

export async function identifyTokenApp(accessToken: string): Promise<TokenApp> {
  const secret = process.env.META_APP_SECRET;
  if (!secret) {
    console.error('[whatsapp/token-app] META_APP_SECRET is not set');
    return { owner: 'unknown' };
  }

  const url = new URL(`${META_API_BASE}/app`);
  url.searchParams.set('fields', 'id');
  url.searchParams.set(
    'appsecret_proof',
    createHmac('sha256', secret).update(accessToken).digest('hex')
  );

  try {
    const response = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data = (await response.json()) as {
      id?: unknown;
      error?: { message?: string };
    };
    if (response.ok && typeof data.id === 'string') {
      return { owner: 'ours', appId: data.id };
    }
    if (/appsecret_proof/i.test(data.error?.message ?? '')) {
      return { owner: 'foreign' };
    }
  } catch {
    return { owner: 'unknown' };
  }
  return { owner: 'unknown' };
}

export async function tokenAppProblem(
  accessToken: string
): Promise<{ error: string; status: number } | null> {
  const app = await identifyTokenApp(accessToken);
  if (app.owner === 'ours') return null;
  return app.owner === 'foreign'
    ? { error: FOREIGN_APP_ERROR, status: 400 }
    : { error: UNKNOWN_APP_ERROR, status: 502 };
}
