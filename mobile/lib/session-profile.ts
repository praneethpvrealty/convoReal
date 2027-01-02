import type {
  SessionAccount,
  SessionProfile,
} from '@shared/lib/auth/session-profile';

import type { Profile } from './types';

type AccountStatus = Pick<SessionAccount, 'status'>;

export type MobileProfileRow = Omit<Profile, 'account_status'> & {
  account?: AccountStatus | AccountStatus[] | null;
};

export function rowToMobileProfile({
  account,
  ...profile
}: MobileProfileRow): Profile {
  const row = Array.isArray(account) ? account[0] : account;
  return { ...profile, account_status: row?.status ?? null };
}

export function toMobileProfile(
  profile: SessionProfile,
  account: AccountStatus | null
): Profile | null {
  if (!profile.account_id || !profile.account_role) return null;
  return {
    account_id: profile.account_id,
    account_role: profile.account_role,
    org_role: profile.org_role,
    full_name: profile.full_name,
    active_ui_language: profile.active_ui_language,
    is_read_only: profile.is_read_only,
    account_status: account?.status ?? null,
  };
}
