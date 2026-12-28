import type { SupabaseClient } from '@supabase/supabase-js';

import { UserFacingError } from '@/lib/auth/account';

const LOGIN_COLUMNS = {
  profiles: 'user_id',
  accounts: 'owner_user_id',
  den_users: 'auth_user_id',
  buyer_users: 'auth_user_id',
} as const;

type LoginUse = keyof typeof LOGIN_COLUMNS;

/**
 * Whether one auth user is also any of these. Phone sign-in resolves to
 * whichever login already holds the number, so a workspace member, a
 * property owner and a buyer can all be the same login. Takes a
 * service-role client, and throws when a check cannot be read: the
 * answer decides whether the login is deleted.
 */
export async function loginIsUsedFor(
  db: SupabaseClient,
  userId: string,
  uses: readonly LoginUse[]
): Promise<boolean> {
  for (const table of uses) {
    const { data, error } = await db
      .from(table)
      .select('id')
      .eq(LOGIN_COLUMNS[table], userId)
      .limit(1);
    if (error) {
      console.error(`[loginIsUsedFor] ${table} lookup failed:`, error);
      throw new UserFacingError('Could not delete your account', 500);
    }
    if (data.length > 0) return true;
  }
  return false;
}
