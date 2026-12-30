import {
  REVOKE_TIMEOUT_MS,
  removePushRegistrations,
  removeStoredSession,
  revokeSession,
  revokeTimeLimit,
  type SessionAuth,
} from '@shared/lib/auth/session-teardown';

import { markSessionEnded } from './ended-session';
import { ENV } from './env';

const GLOBAL_REVOKE = /\/auth\/v1\/logout\?scope=global$/;

export function limitGlobalRevoke(send: typeof fetch): typeof fetch {
  return async (input, init) => {
    if (!GLOBAL_REVOKE.test(String(input))) return send(input, init);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REVOKE_TIMEOUT_MS);
    try {
      return await send(input, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };
}

let pushToken: string | undefined;

export function rememberPushToken(token: string): void {
  pushToken = token;
}

async function endOnServer(
  auth: SessionAuth,
  accessToken: string
): Promise<void> {
  const inTime = revokeTimeLimit();
  const project = { url: ENV.supabaseUrl, anonKey: ENV.supabaseAnonKey };
  await Promise.all([
    pushToken &&
      removePushRegistrations(project, accessToken, inTime, pushToken),
    revokeSession(auth, accessToken, inTime).then(async (everywhere) => {
      if (everywhere) {
        await removePushRegistrations(project, accessToken, inTime);
      }
    }),
  ]);
}

export async function endPhoneSession(
  auth: SessionAuth,
  accessToken: string | undefined
): Promise<void> {
  if (accessToken) markSessionEnded(accessToken);
  const revoked = accessToken
    ? endOnServer(auth, accessToken)
    : Promise.resolve();
  try {
    await removeStoredSession(auth);
  } finally {
    await revoked;
  }
}
