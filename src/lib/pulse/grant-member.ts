import { cookies } from 'next/headers';
import type { ShareGrant } from '@/lib/inventory/share-grants';
import {
  grantMemberCookie,
  isGrantMemberSession,
  isMemberView,
} from './member-view';

export async function isGrantOpenedByMember(
  grant: Pick<ShareGrant, 'id' | 'account_id'>,
  member: unknown
): Promise<boolean> {
  if (isMemberView(grant.account_id, member)) return true;
  const session = (await cookies()).get(grantMemberCookie(grant.id))?.value;
  return isGrantMemberSession(grant.id, session);
}
