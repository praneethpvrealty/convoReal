import { NextResponse } from 'next/server';

import {
  requireWriteRole,
  toErrorResponse,
  type AccountContext,
} from '@/lib/auth/account';
import {
  CONTACT_PHOTO_MAX_BYTES,
  CONTACT_PHOTO_TOO_LARGE,
} from '@/lib/contacts/photo-ref';
import {
  removeContactPhotos,
  renderContactPhoto,
  storeContactPhoto,
} from '@/lib/contacts/photo-storage';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';

const PHOTO_WRITES = { limit: 300, windowMs: 60_000 };

const photoChanged = () =>
  NextResponse.json(
    {
      error: 'This contact changed while you were saving. Refresh and retry.',
      code: 'CONTACT_CHANGED',
    },
    { status: 409 }
  );

const photoTooLarge = () =>
  NextResponse.json(
    { error: CONTACT_PHOTO_TOO_LARGE, code: 'FILE_TOO_LARGE' },
    { status: 413 }
  );

const contactNotFound = () =>
  NextResponse.json({ error: 'Contact not found' }, { status: 404 });

async function currentPhoto(ctx: AccountContext, contactId: string) {
  const { data, error } = await ctx.supabase
    .from('contacts')
    .select('id, avatar_url')
    .eq('id', contactId)
    .eq('account_id', ctx.accountId)
    .eq('is_merged', false)
    .maybeSingle();
  if (error) throw new Error(`Contact lookup failed: ${error.message}`);
  return data as { id: string; avatar_url: string | null } | null;
}

// Conditional on the photo the caller read, so two saves racing each other
// cannot both win and strand the loser's file in the bucket.
async function swapPhoto(
  ctx: AccountContext,
  contactId: string,
  previous: string | null,
  next: string | null
): Promise<boolean> {
  const { data, error } = await ctx.supabase
    .from('contacts')
    .update({ avatar_url: next })
    .eq('id', contactId)
    .eq('account_id', ctx.accountId)
    .eq('is_merged', false)
    .filter('avatar_url', previous === null ? 'is' : 'eq', previous)
    .select('id');
  if (error) throw new Error(`Contact photo save failed: ${error.message}`);
  return !!data?.length;
}

// POST /api/contacts/[id]/photo — the image bytes as the body, resized to a
// small square and stored in the private contact-photos bucket. The phone
// import adds `?keepExisting=1` so it never replaces a photo already chosen.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireWriteRole('agent');
    const { id: contactId } = await params;

    const limit = await checkRateLimit(
      `contactPhoto:${ctx.userId}`,
      PHOTO_WRITES
    );
    if (!limit.success) return rateLimitResponse(limit);

    if (
      Number(request.headers.get('content-length')) > CONTACT_PHOTO_MAX_BYTES
    ) {
      return photoTooLarge();
    }
    const upload = Buffer.from(await request.arrayBuffer());
    if (upload.length === 0) {
      return NextResponse.json({ error: 'Choose a photo.' }, { status: 400 });
    }
    if (upload.length > CONTACT_PHOTO_MAX_BYTES) return photoTooLarge();

    const contact = await currentPhoto(ctx, contactId);
    if (!contact) return contactNotFound();
    const keepExisting =
      new URL(request.url).searchParams.get('keepExisting') === '1';
    if (keepExisting && contact.avatar_url) {
      return NextResponse.json({ data: { avatar_url: contact.avatar_url } });
    }

    const photo = await renderContactPhoto(upload);
    if (!photo) {
      return NextResponse.json(
        {
          error: 'That file could not be read as a photo. Use a JPG or PNG.',
          code: 'UNSUPPORTED_TYPE',
        },
        { status: 415 }
      );
    }

    const stored = await storeContactPhoto(ctx.accountId, contactId, photo);
    let saved = false;
    try {
      saved = await swapPhoto(ctx, contactId, contact.avatar_url, stored);
    } finally {
      if (!saved) await removeContactPhotos(ctx.accountId, [stored]);
    }
    if (!saved) return photoChanged();

    await removeContactPhotos(ctx.accountId, [contact.avatar_url]);
    return NextResponse.json({ data: { avatar_url: stored } });
  } catch (err) {
    return toErrorResponse(err);
  }
}

// DELETE /api/contacts/[id]/photo
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireWriteRole('agent');
    const { id: contactId } = await params;

    const limit = await checkRateLimit(
      `contactPhoto:${ctx.userId}`,
      PHOTO_WRITES
    );
    if (!limit.success) return rateLimitResponse(limit);

    const contact = await currentPhoto(ctx, contactId);
    if (!contact) return contactNotFound();
    if (contact.avatar_url) {
      if (!(await swapPhoto(ctx, contactId, contact.avatar_url, null))) {
        return photoChanged();
      }
      await removeContactPhotos(ctx.accountId, [contact.avatar_url]);
    }
    return NextResponse.json({ data: { avatar_url: null } });
  } catch (err) {
    return toErrorResponse(err);
  }
}
