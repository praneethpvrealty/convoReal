interface RevokeError {
  name?: string;
  status?: number;
}

export interface SessionAuth {
  getSession(): Promise<{
    data: { session: { access_token: string } | null };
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

function sessionIsGone(error: RevokeError | null): boolean {
  return (
    !error ||
    error.name === 'AuthSessionMissingError' ||
    SESSION_GONE_STATUSES.includes(error.status ?? 0)
  );
}

export async function revokeSession(
  auth: SessionAuth,
  accessToken: string,
  inTime: TimeLimit = revokeTimeLimit()
): Promise<void> {
  const everywhere = await inTime(auth.admin.signOut(accessToken, 'global'));
  if (everywhere && sessionIsGone(everywhere.error)) return;
  await inTime(auth.admin.signOut(accessToken, 'local'));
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

export function sessionIdOf(accessToken: unknown): string | null {
  if (typeof accessToken !== 'string') return null;
  try {
    const { session_id: id } = JSON.parse(
      decodeBase64Url(accessToken.split('.')[1])
    );
    return typeof id === 'string' && id ? id : null;
  } catch {
    return null;
  }
}
