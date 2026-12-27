import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { CONTACT_PHOTO_URL_BATCH } from '@/lib/contacts/photo-ref';
import { signContactPhotos } from '@/lib/contacts/photo-storage';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';

const PHOTO_READS = { limit: 240, windowMs: 60_000 };
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// POST /api/contacts/photos — { ids } → short-lived links to those
// contacts' photos, keyed by contact id. A contact without one is absent.
export async function POST(request: Request) {
  try {
    const ctx = await requireRole('viewer');

    const limit = await checkRateLimit(
      `contactPhotos:${ctx.userId}`,
      PHOTO_READS
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as {
      ids?: unknown;
    } | null;
    const ids = Array.isArray(body?.ids)
      ? [
          ...new Set(
            body.ids.filter(
              (id): id is string => typeof id === 'string' && UUID.test(id)
            )
          ),
        ]
      : [];
    if (ids.length > CONTACT_PHOTO_URL_BATCH) {
      return NextResponse.json(
        { error: `Ask for at most ${CONTACT_PHOTO_URL_BATCH} photos at once.` },
        { status: 400 }
      );
    }
    if (ids.length === 0) return NextResponse.json({ data: {} });

    const { data, error } = await ctx.supabase
      .from('contacts')
      .select('id, avatar_url')
      .eq('account_id', ctx.accountId)
      .in('id', ids)
      .not('avatar_url', 'is', null);
    if (error) throw new Error(`Contact photo lookup failed: ${error.message}`);

    return NextResponse.json({
      data: await signContactPhotos(
        ctx.accountId,
        (data ?? []) as { id: string; avatar_url: string | null }[]
      ),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
