import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

import { contactPhoneNumbers } from '@/lib/contacts/phone-numbers';
import { LOOKUP_FAILED_MESSAGE } from '@/lib/showcase/archived-workspace';
import { normalizePhone } from '@/lib/whatsapp/phone-utils';

export const BLOCKED_PHONE_MESSAGE = 'This request could not be sent.';

const PAGE = 1000;

const lastDigits = (phone: string) => normalizePhone(phone).slice(-10);

export async function isBlockedPhone(
  admin: SupabaseClient,
  accountId: string,
  phone: string
): Promise<boolean> {
  const wanted = lastDigits(phone);
  if (wanted.length < 8) return false;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from('contacts')
      .select('phone, secondary_phones')
      .eq('account_id', accountId)
      .not('blocked_at', 'is', null)
      .order('id')
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Blocked phone lookup failed: ${error.message}`);
    const rows = data ?? [];
    if (
      rows.some((row) =>
        contactPhoneNumbers(row).some((own) => lastDigits(own) === wanted)
      )
    ) {
      return true;
    }
    if (rows.length < PAGE) return false;
  }
}

export async function blockedPhoneResponse(
  admin: SupabaseClient,
  accountId: string,
  phone: string
): Promise<NextResponse | null> {
  try {
    return (await isBlockedPhone(admin, accountId, phone))
      ? NextResponse.json({ error: BLOCKED_PHONE_MESSAGE }, { status: 403 })
      : null;
  } catch (err) {
    console.error('[blocked-phone]', err);
    return NextResponse.json({ error: LOOKUP_FAILED_MESSAGE }, { status: 503 });
  }
}
