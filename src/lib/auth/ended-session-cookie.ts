import {
  combineChunks,
  parseCookieHeader,
  serializeCookieHeader,
  stringFromBase64URL,
} from '@supabase/ssr';

import { sessionIdOf } from './session-teardown';

export const ENDED_SESSION_COOKIE = 'convoreal-ended-session';
export const SESSION_COOKIE = /^sb-.+-auth-token(\.\d+)?$/;

const MAX_AGE_SECONDS = 400 * 24 * 60 * 60;
const ENCODED = 'base64-';

interface Cookie {
  name: string;
  value?: string;
}

export async function storedSessionId(
  cookies: Cookie[]
): Promise<string | null> {
  const project = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname.split(
    '.'
  )[0];
  const stored = await combineChunks(
    `sb-${project}-auth-token`,
    (name) => cookies.find((cookie) => cookie.name === name)?.value
  );
  if (!stored) return null;
  try {
    const json = stored.startsWith(ENCODED)
      ? stringFromBase64URL(stored.slice(ENCODED.length))
      : stored;
    return sessionIdOf(JSON.parse(json).access_token);
  } catch {
    return null;
  }
}

export async function markStoredSessionEnded(): Promise<void> {
  const id = await storedSessionId(parseCookieHeader(document.cookie));
  if (!id) return;
  document.cookie = serializeCookieHeader(ENDED_SESSION_COOKIE, id, {
    path: '/',
    maxAge: MAX_AGE_SECONDS,
    sameSite: 'lax',
    secure: window.location.protocol === 'https:',
  });
}
