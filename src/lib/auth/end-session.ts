import { markStoredSessionEnded } from './ended-session-cookie';
import {
  removePushRegistrations,
  removeStoredSession,
  revokeSession,
  revokeTimeLimit,
  sessionIsGone,
  type SessionAuth,
} from './session-teardown';

const project = () => ({
  url: process.env.NEXT_PUBLIC_SUPABASE_URL!,
  anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
});

export async function endSession(auth: SessionAuth): Promise<void> {
  await markStoredSessionEnded().catch(() => undefined);

  const inTime = revokeTimeLimit();
  const current = await inTime(auth.getSession());
  const accessToken = current?.data.session?.access_token;
  if (accessToken && (await revokeSession(auth, accessToken, inTime))) {
    await removePushRegistrations(project(), accessToken, inTime);
  }

  await removeStoredSession(auth);
}

/** Sign out of all devices. Unlike endSession, a revoke that fails is returned
 *  and leaves everybody signed in. */
export async function endEverySession(auth: SessionAuth) {
  const { data, error: sessionError } = await auth.getSession();
  if (sessionError) return sessionError;

  const accessToken = data.session?.access_token;
  if (accessToken) {
    const { error } = await auth.admin.signOut(accessToken, 'global');
    if (!sessionIsGone(error)) return error;
    if (!error) {
      await removePushRegistrations(project(), accessToken, revokeTimeLimit());
    }
  }

  await removeStoredSession(auth);
  return null;
}

/** For a password change, which ends every session but this browser's. */
export async function removeSignedOutPhones(auth: SessionAuth): Promise<void> {
  const inTime = revokeTimeLimit();
  const current = await inTime(auth.getSession());
  const accessToken = current?.data.session?.access_token;
  if (accessToken) {
    await removePushRegistrations(project(), accessToken, inTime);
  }
}
