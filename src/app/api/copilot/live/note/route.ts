import { NextResponse } from 'next/server';

import { requireWriteRole, toErrorResponse } from '@/lib/auth/account';
import { COPILOT_LIVE_ENABLED } from '@/lib/copilot/config';
import { entityHref } from '@/lib/copilot/entities';
import { LIVE_NOTE_FAILED, readLiveNote } from '@/lib/copilot/live/note';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

const ALREADY_SAVED = '23505';

export async function POST(request: Request) {
  try {
    const ctx = await requireWriteRole('agent');
    if (!COPILOT_LIVE_ENABLED) {
      return NextResponse.json(
        { error: 'Helper Live is switched off.' },
        { status: 404 }
      );
    }
    const limit = await checkRateLimit(
      `copilot-live-note:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as {
      note?: unknown;
    } | null;
    const note = readLiveNote(body?.note);
    if (!note) {
      return NextResponse.json({ error: LIVE_NOTE_FAILED }, { status: 400 });
    }

    const { data: contact, error: contactError } = await ctx.supabase
      .from('contacts')
      .select('id')
      .eq('account_id', ctx.accountId)
      .eq('id', note.contactId)
      .maybeSingle();
    if (contactError) throw new Error(contactError.message);
    if (!contact) {
      return NextResponse.json(
        { error: 'That contact is no longer here.' },
        { status: 404 }
      );
    }

    const { error } = await ctx.supabase.from('contact_notes').insert({
      id: note.id,
      contact_id: note.contactId,
      user_id: ctx.userId,
      account_id: ctx.accountId,
      note_text: note.text,
    });
    if (error && error.code !== ALREADY_SAVED) throw new Error(error.message);
    if (error) {
      const { data: saved } = await ctx.supabase
        .from('contact_notes')
        .select('id')
        .eq('account_id', ctx.accountId)
        .eq('contact_id', note.contactId)
        .eq('id', note.id)
        .maybeSingle();
      if (!saved) {
        return NextResponse.json({ error: LIVE_NOTE_FAILED }, { status: 409 });
      }
    }
    return NextResponse.json(
      { data: { navigateTo: entityHref('contact', note.contactId) } },
      { status: error ? 200 : 201 }
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
