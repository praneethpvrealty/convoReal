import { NextResponse } from 'next/server';
import type { AccountContext } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { BILLING_DETAILS_REQUIRED } from '@/lib/invoices/billing-details';

/** Null once the workspace has billing details, else the answer to send
 *  instead of starting a payment. Only the owner gets the code, because only
 *  the owner can enter them. */
export async function billingDetailsRequired(
  ctx: Pick<AccountContext, 'accountId' | 'role'>
): Promise<NextResponse | null> {
  const { data, error } = await supabaseAdmin()
    .from('billing_details')
    .select('id')
    .eq('account_id', ctx.accountId)
    .maybeSingle();
  if (error) {
    console.error('[billing] billing details not read:', error);
    return NextResponse.json(
      { error: 'Your payment could not be started. Please try again.' },
      { status: 500 }
    );
  }
  if (data) return null;
  return NextResponse.json(
    ctx.role === 'owner'
      ? {
          error:
            'Add your billing details in Settings → Billing before you pay.',
          code: BILLING_DETAILS_REQUIRED,
        }
      : {
          error:
            'The workspace owner needs to add billing details in Settings → Billing before anyone can pay.',
        },
    { status: 409 }
  );
}
