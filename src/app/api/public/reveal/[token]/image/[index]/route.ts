import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { ownPhotoKey, PRIVATE_BUCKET } from '@/lib/inventory/gated-photos';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { maskPhone } from '@/lib/inventory/location-guard';
import { watermarkImage, watermarkLabel } from '@/lib/storage/watermark';
import { archivedWorkspaceResponse } from '@/lib/showcase/archived-workspace';

const REVEAL_IMAGE_LIMIT = { limit: 60, windowMs: 60_000 };

// GET /api/public/reveal/[token]/image/[index]
// Streams one private photo to the holder of an approved, unexpired
// location-reveal token. The token is validated on every request — the
// bucket itself has no public read policy.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string; index: string }> }
) {
  try {
    const { token, index } = await params;
    const i = Number.parseInt(index, 10);
    if (!token || token.length < 20 || !Number.isInteger(i) || i < 0) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    }

    const ip =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      'unknown';
    const limit = await checkRateLimit(`revealImage:${ip}`, REVEAL_IMAGE_LIMIT);
    if (!limit.success) return rateLimitResponse(limit);

    const admin = supabaseAdmin();
    const { data: locRequest } = await admin
      .from('property_location_requests')
      .select(
        'id, account_id, status, share_token_expires_at, requester_phone, property:properties(account_id, private_images, moderation_hold_at)'
      )
      .eq('share_token', token)
      .maybeSingle();

    if (!locRequest || locRequest.status !== 'approved') {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    const property = (
      Array.isArray(locRequest.property)
        ? locRequest.property[0]
        : locRequest.property
    ) as {
      account_id: string;
      private_images?: string[] | null;
      moderation_hold_at?: string | null;
    } | null;
    if (
      !property ||
      property.account_id !== locRequest.account_id ||
      property.moderation_hold_at
    ) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    const archived = await archivedWorkspaceResponse(
      admin,
      locRequest.account_id
    );
    if (archived) return archived;
    if (
      locRequest.share_token_expires_at &&
      new Date() > new Date(locRequest.share_token_expires_at)
    ) {
      return NextResponse.json({ error: 'Link expired' }, { status: 410 });
    }
    const list = Array.isArray(property?.private_images)
      ? property.private_images
      : [];
    const key = ownPhotoKey(property?.account_id, PRIVATE_BUCKET, list[i]);
    if (!key) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const { data: file, error: downloadError } = await admin.storage
      .from(PRIVATE_BUCKET)
      .download(key);
    if (downloadError || !file) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    // Traceable back to the approved request that opened it — the
    // requester sees their own masked number on every photo.
    const requesterPhone = (locRequest as { requester_phone?: string })
      .requester_phone;
    const { buffer, contentType } = await watermarkImage(
      Buffer.from(await file.arrayBuffer()),
      watermarkLabel({
        viewerLabel: requesterPhone ? maskPhone(requesterPhone) : null,
        reference: token.slice(0, 8).toUpperCase(),
      })
    );

    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    console.error('[GET public/reveal image] Error:', err);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
