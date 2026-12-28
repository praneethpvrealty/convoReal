import { markStoredSessionEnded } from './ended-session-cookie';
import {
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
  if (accessToken) await revokeSession(auth, accessToken, inTime);

  await removeStoredSession(auth);
}
