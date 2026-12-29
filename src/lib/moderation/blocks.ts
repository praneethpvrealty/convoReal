import type { SupabaseClient } from '@supabase/supabase-js';

interface BlockScope {
  accountId: string;
  blockedAccountId: string;
  ownerContactId: string | null;
}

export async function isAccountBlocked(
  admin: SupabaseClient,
  { accountId, blockedAccountId, ownerContactId }: BlockScope
): Promise<boolean> {
  const query = admin
    .from('account_blocks')
    .select('id')
    .eq('account_id', accountId)
    .eq('blocked_account_id', blockedAccountId);
  const { data, error } = await (
    ownerContactId
      ? query.eq('owner_contact_id', ownerContactId)
      : query.is('owner_contact_id', null)
  )
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data !== null;
}

export async function setAccountBlocks(
  admin: SupabaseClient,
  scopes: BlockScope[],
  blocked: boolean,
  userId: string
): Promise<void> {
  if (blocked) {
    const { error } = await admin.from('account_blocks').upsert(
      scopes.map((scope) => ({
        account_id: scope.accountId,
        blocked_account_id: scope.blockedAccountId,
        owner_contact_id: scope.ownerContactId,
        created_by: userId,
      })),
      {
        onConflict: 'account_id,blocked_account_id,owner_contact_id',
        ignoreDuplicates: true,
      }
    );
    if (error) throw error;
    return;
  }
  for (const scope of scopes) {
    const query = admin
      .from('account_blocks')
      .delete()
      .eq('account_id', scope.accountId)
      .eq('blocked_account_id', scope.blockedAccountId);
    const { error } = await (scope.ownerContactId
      ? query.eq('owner_contact_id', scope.ownerContactId)
      : query.is('owner_contact_id', null));
    if (error) throw error;
  }
}

export async function carryOwnerBlocks(
  admin: SupabaseClient,
  accountId: string,
  fromContactId: string,
  toContactId: string,
  userId: string
): Promise<void> {
  const { data, error } = await admin
    .from('account_blocks')
    .select('blocked_account_id')
    .eq('account_id', accountId)
    .eq('owner_contact_id', fromContactId);
  if (error) throw error;
  if (!data?.length) return;
  await setAccountBlocks(
    admin,
    data.map((row) => ({
      accountId,
      blockedAccountId: row.blocked_account_id as string,
      ownerContactId: toContactId,
    })),
    true,
    userId
  );
}
