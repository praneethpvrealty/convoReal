import {
  REVOKE_TIMEOUT_MS,
  removeStoredSession,
  revokeSession,
  type SessionAuth,
} from '@shared/lib/auth/session-teardown';

import { markSessionEnded } from './ended-session';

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

export async function endPhoneSession(
  auth: SessionAuth,
  accessToken: string | undefined
): Promise<void> {
  if (accessToken) markSessionEnded(accessToken);
  const revoked = accessToken
    ? revokeSession(auth, accessToken)
    : Promise.resolve();
  try {
    await removeStoredSession(auth);
  } finally {
    await revoked;
  }
}
