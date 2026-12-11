import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/supabase/admin';

interface GrantRow {
  id: string;
  scopes: string[];
  created_at: string;
  last_used_at: string | null;
  client: { client_name: string } | { client_name: string }[] | null;
}

export async function GET() {
  try {
    const ctx = await requireRole('admin');

    const { data, error } = await supabaseAdmin()
      .from('oauth_grants')
      .select(
        'id, scopes, created_at, last_used_at, client:oauth_clients!inner(client_name)'
      )
      .eq('account_id', ctx.accountId)
      .is('revoked_at', null)
      .order('created_at', { ascending: false })
      .limit(100)
      .returns<GrantRow[]>();

    if (error) {
      console.error('[GET /api/account/connected-apps] fetch error:', error);
      return NextResponse.json(
        { error: 'Failed to load connected apps' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      data: (data ?? []).map((row) => ({
        id: row.id,
        name:
          (Array.isArray(row.client) ? row.client[0] : row.client)
            ?.client_name ?? 'Connected app',
        scopes: row.scopes,
        created_at: row.created_at,
        last_used_at: row.last_used_at,
      })),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
