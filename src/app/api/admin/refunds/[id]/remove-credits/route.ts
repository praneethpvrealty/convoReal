import { NextResponse } from 'next/server';
import { toErrorResponse } from '@/lib/auth/account';
import { requirePlatformAdmin } from '@/lib/auth/platform-admin';
import { supabaseAdmin } from '@/lib/supabase/admin';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// POST /api/admin/refunds/[id]/remove-credits
// Takes back the credits a refunded payment bought that the workspace has not
// used. The database works out how many when it is called, so nothing from
// the browser decides the amount.
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let auth: { userId: string };
  try {
    auth = await requirePlatformAdmin();
  } catch (err) {
    return toErrorResponse(err);
  }

  const { id } = await params;
  if (!UUID.test(id)) {
    return NextResponse.json({ error: 'Refund not found' }, { status: 404 });
  }
  const { data: removed, error } = await supabaseAdmin().rpc(
    'remove_refunded_credits',
    { p_refund_id: id, p_admin_user_id: auth.userId }
  );
  if (error) {
    console.error('[admin/refunds/remove-credits] failed:', error);
    return NextResponse.json(
      { error: 'The credits could not be taken back. Please try again.' },
      { status: 500 }
    );
  }
  if (removed === null) {
    return NextResponse.json({ error: 'Refund not found' }, { status: 404 });
  }
  if (removed === 0) {
    return NextResponse.json(
      { error: 'There are no unused credits left to take back.' },
      { status: 409 }
    );
  }
  return NextResponse.json({ data: { removed } });
}
