import { UnauthorizedError } from '@/lib/auth/account';
import { isUnavailable, type VerifiedUserAuth } from '@/lib/auth/verified-user';

/** Callers are identified from their access token, which outlives a session
 *  ended elsewhere (ACC-012). This asks the auth server whether the session is
 *  still there, for the few writes that would outlast it. */
export async function requireLiveSession(
  auth: Pick<VerifiedUserAuth, 'getUser'>
): Promise<void> {
  const { data, error } = await auth.getUser();
  if (data?.user && !error) return;
  if (isUnavailable(error)) throw new Error('Could not check the session');
  throw new UnauthorizedError();
}
