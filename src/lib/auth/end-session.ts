import { markStoredSessionEnded } from './ended-session-cookie';
import {
  removePushRegistrations,
  removeStoredSession,
  revokeSession,
  revokeTimeLimit,
  type SessionAuth,
} from './session-teardown';

export async function endSession(auth: SessionAuth): Promise<void> {
  await markStoredSessionEnded().catch(() => undefined);

  const inTime = revokeTimeLimit();
  const current = await inTime(auth.getSession());
  const accessToken = current?.data.session?.access_token;
  if (accessToken && (await revokeSession(auth, accessToken, inTime))) {
    await removePushRegistrations(
      {
        url: process.env.NEXT_PUBLIC_SUPABASE_URL!,
        anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      },
      accessToken,
      inTime
    );
  }

  await removeStoredSession(auth);
}
