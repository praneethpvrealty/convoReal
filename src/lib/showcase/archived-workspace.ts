import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

export const LOOKUP_FAILED_MESSAGE =
  'This is not available right now. Please try again in a minute.';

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
    throw new Error(`Workspace status lookup failed: ${error.message}`);
  }
  return data?.status === 'archived';
}

export async function archivedWorkspaceResponse(
  admin: SupabaseClient,
  accountId: string
): Promise<NextResponse | null> {
  try {
    return (await isWorkspaceArchived(admin, accountId))
      ? NextResponse.json(
          { error: 'This showcase is unavailable.' },
          { status: 404 }
        )
      : null;
  } catch (err) {
    console.error('[archived-workspace]', err);
    return NextResponse.json({ error: LOOKUP_FAILED_MESSAGE }, { status: 503 });
  }
}
