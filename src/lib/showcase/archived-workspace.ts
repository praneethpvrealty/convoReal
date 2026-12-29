import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

export async function isWorkspaceArchived(
  admin: SupabaseClient,
  accountId: string
): Promise<boolean> {
  const { data, error } = await admin
    .from('accounts')
    .select('status')
    .eq('id', accountId)
    .maybeSingle();
  if (error) {
    console.error('[archived-workspace] lookup failed:', error.message);
    return false;
  }
  return data?.status === 'archived';
}

export async function archivedWorkspaceResponse(
  admin: SupabaseClient,
  accountId: string
): Promise<NextResponse | null> {
  return (await isWorkspaceArchived(admin, accountId))
    ? NextResponse.json(
        { error: 'This showcase is unavailable.' },
        { status: 404 }
      )
    : null;
}
