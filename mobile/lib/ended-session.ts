import { AuthRetryableFetchError } from '@supabase/supabase-js';

import { sessionIdOf } from '@shared/lib/auth/session-teardown';

interface SessionStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

const endedIds = new Set<string>();

export function markSessionEnded(accessToken: string): void {
  const id = sessionIdOf(accessToken);
  if (id) endedIds.add(id);
}

export function isSessionEnded(
  session: { access_token?: unknown } | null | undefined
): boolean {
  const id = sessionIdOf(session?.access_token);
  return id !== null && endedIds.has(id);
}

function holdsEndedSession(value: string): boolean {
  if (endedIds.size === 0) return false;
  try {
    return isSessionEnded(JSON.parse(value));
  } catch {
    return false;
  }
}

export function refuseEndedSessions(storage: SessionStorage): SessionStorage {
  const refuse = () =>
    new AuthRetryableFetchError('This session was signed out', 0);

  return {
    getItem: (key) => storage.getItem(key),
    removeItem: (key) => storage.removeItem(key),
    async setItem(key, value) {
      if (holdsEndedSession(value)) throw refuse();
      await storage.setItem(key, value);
      if (holdsEndedSession(value)) {
        await storage.removeItem(key);
        throw refuse();
      }
    },
  };
}
