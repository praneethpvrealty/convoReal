interface RevokeError {
  name?: string;
  message?: string;
  status?: number;
}

export interface SessionAuth {
  getSession(): Promise<{
    data: { session: { access_token: string } | null };
    error?: RevokeError | null;
  }>;
  admin: {
    signOut(
      accessToken: string,
      scope: 'global' | 'local'
    ): Promise<{ error: RevokeError | null }>;
  };
}

type TimeLimit = <T>(work: Promise<T>) => Promise<T | null>;

export const REVOKE_TIMEOUT_MS = 2_000;

const SESSION_GONE_STATUSES = [401, 403, 404];

const BASE64_URL =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function revokeTimeLimit(): TimeLimit {
  const deadline = new Promise<null>((resolve) =>
    setTimeout(resolve, REVOKE_TIMEOUT_MS, null)
  );
  return (work) => Promise.race([work.catch(() => null), deadline]);
}

export function sessionIsGone(error: RevokeError | null): boolean {
  return (
    !error ||
    error.name === 'AuthSessionMissingError' ||
    SESSION_GONE_STATUSES.includes(error.status ?? 0)
  );
}

/** Answers true only when Supabase confirmed that every session has ended. */
export async function revokeSession(
  auth: SessionAuth,
  accessToken: string,
  inTime: TimeLimit = revokeTimeLimit()
): Promise<boolean> {
  const everywhere = await inTime(auth.admin.signOut(accessToken, 'global'));
  if (everywhere && !everywhere.error) return true;
  if (everywhere && sessionIsGone(everywhere.error)) return false;
  await inTime(auth.admin.signOut(accessToken, 'local'));
  return false;
}

/** Stops push to every phone of the login, or to the one named. The database
 *  lets a login delete its own registrations only. */
export async function removePushRegistrations(
  project: { url: string; anonKey: string },
  accessToken: string,
  inTime: TimeLimit,
  pushToken?: string
): Promise<void> {
  const userId = claimOf(accessToken, 'sub');
  if (!userId) return;
  const phone = pushToken
    ? `&expo_push_token=eq.${encodeURIComponent(pushToken)}`
    : '';
  const request = new AbortController();
  await inTime(
    fetch(
      `${project.url}/rest/v1/notification_devices?user_id=eq.${encodeURIComponent(userId)}${phone}`,
      {
        method: 'DELETE',
        headers: {
          apikey: project.anonKey,
          Authorization: `Bearer ${accessToken}`,
        },
        signal: request.signal,
      }
    )
  );
  request.abort();
}

export function removeStoredSession(auth: SessionAuth): Promise<void> {
  return (
    auth as SessionAuth & { _removeSession(): Promise<void> }
  )._removeSession();
}

function decodeBase64Url(text: string): string {
  let decoded = '';
  let pending = 0;
  let bits = 0;
  for (const char of text) {
    pending = ((pending << 6) | BASE64_URL.indexOf(char)) & 0xfff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      decoded += String.fromCharCode((pending >> bits) & 0xff);
    }
  }
  return decoded;
}

function claimOf(accessToken: string, name: string): string | null {
  try {
    const value = JSON.parse(decodeBase64Url(accessToken.split('.')[1]))[name];
    return typeof value === 'string' && value ? value : null;
  } catch {
    return null;
  }
}

export function sessionIdOf(accessToken: unknown): string | null {
  return typeof accessToken === 'string'
    ? claimOf(accessToken, 'session_id')
    : null;
}
