import { NextResponse } from 'next/server';
import { toErrorResponse } from '@/lib/auth/account';
import { requirePlatformAdmin } from '@/lib/auth/platform-admin';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  rankActivation,
  type AccountActivationRow,
} from '@/lib/admin/account-activation';

interface ActivationDbRow {
  account_id: string;
  account_name: string;
  created_at: string;
  owner_name: string | null;
  owner_email: string | null;
  owner_phone: string | null;
  members: number | string;
  whatsapp_connected: boolean;
  properties: number | string;
  contacts: number | string;
  last_active_at: string | null;
}

export async function GET() {
  try {
    await requirePlatformAdmin();
  } catch (err) {
    return toErrorResponse(err);
  }

  const { data, error } = await supabaseAdmin().rpc('admin_account_activation');
  if (error) {
    console.error('[GET /api/admin/account-activation] fetch error:', error);
    return NextResponse.json(
      { error: 'Failed to load account activation' },
      { status: 500 }
    );
  }

  const rows: AccountActivationRow[] = ((data ?? []) as ActivationDbRow[]).map(
    (row) => ({
      accountId: row.account_id,
      accountName: row.account_name,
      createdAt: row.created_at,
      ownerName: row.owner_name,
      ownerEmail: row.owner_email,
      ownerPhone: row.owner_phone,
      members: Number(row.members),
      whatsappConnected: row.whatsapp_connected,
      properties: Number(row.properties),
      contacts: Number(row.contacts),
      lastActiveAt: row.last_active_at,
    })
  );

  return NextResponse.json({ data: rankActivation(rows, new Date()) });
}
