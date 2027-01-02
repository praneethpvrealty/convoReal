import { NextResponse } from 'next/server';

import { filesUnlocked } from '@/lib/documents/file-links';
import {
  deliverableDocumentEntries,
  type DeliverableDocumentSource,
  documentDisplayName,
  parsePropertyDocuments,
} from '@/lib/inventory/documents';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { archivedWorkspaceResponse } from '@/lib/showcase/archived-workspace';
import { ownObjectKey } from '@/lib/storage/url';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const maxDuration = 120;

const DOCUMENT_FILE_LIMIT = { limit: 60, windowMs: 60_000 };
const DOCUMENT_BUCKETS = ['property-documents', 'property-images'];
const SHOWN_IN_BROWSER = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
];

const refuse = (error: string, status: number) =>
  NextResponse.json(
    { error },
    { status, headers: { 'Cache-Control': 'private, no-store' } }
  );

// GET /api/public/documents/[token]/[index]
// One document to the holder of an approved, unexpired document link. The
// request is checked on every open, so expiry, a moderation hold and an
// archived workspace take effect on the next click.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string; index: string }> }
) {
  try {
    const { token, index } = await params;
    const i = Number(index);
    if (!token || token.length < 20 || !Number.isInteger(i) || i < 0) {
      return refuse('Invalid request', 400);
    }
    const ip =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      'unknown';
    const limit = await checkRateLimit(
      `documentFile:${ip}`,
      DOCUMENT_FILE_LIMIT
    );
    if (!limit.success) return rateLimitResponse(limit);

    const admin = supabaseAdmin();
    const { data: docRequest, error } = await admin
      .from('property_document_requests')
      .select(
        'id, account_id, status, access_password, share_token_expires_at, property:properties(account_id, documents, type, floor_plans, moderation_hold_at)'
      )
      .eq('share_token', token)
      .maybeSingle();
    if (error) throw error;
    const property = (
      Array.isArray(docRequest?.property)
        ? docRequest.property[0]
        : docRequest?.property
    ) as
      | (DeliverableDocumentSource & {
          account_id: string;
          moderation_hold_at?: string | null;
        })
      | null
      | undefined;
    if (
      !docRequest ||
      !property ||
      property.account_id !== docRequest.account_id ||
      property.moderation_hold_at ||
      docRequest.status !== 'approved'
    ) {
      return refuse('Not found', 404);
    }
    const archived = await archivedWorkspaceResponse(
      admin,
      docRequest.account_id
    );
    if (archived) return archived;
    if (
      !docRequest.share_token_expires_at ||
      new Date() > new Date(docRequest.share_token_expires_at)
    ) {
      return refuse('This link has expired', 410);
    }
    if (
      !filesUnlocked(
        token,
        docRequest,
        new URL(request.url).searchParams.get('k')
      )
    ) {
      return refuse('Password required', 401);
    }

    const doc = parsePropertyDocuments(deliverableDocumentEntries(property))[i];
    if (!doc) return refuse('Not found', 404);
    const own = DOCUMENT_BUCKETS.map((bucket) => ({
      bucket,
      key: ownObjectKey(bucket, docRequest.account_id, doc.url),
    })).find((candidate) => candidate.key !== null);
    if (!own?.key) {
      if (!/^https?:\/\//i.test(doc.url)) return refuse('Not found', 404);
      return NextResponse.redirect(doc.url, {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }

    const { data: file, error: downloadError } = await admin.storage
      .from(own.bucket)
      .download(own.key);
    if (downloadError || !file) return refuse('Document unavailable', 404);

    const type = file.type.split(';')[0].trim().toLowerCase();
    const shown = SHOWN_IN_BROWSER.includes(type);
    const name = encodeURIComponent(documentDisplayName(doc.url, i));
    return new Response(file.stream(), {
      headers: {
        'Content-Type': shown ? type : 'application/octet-stream',
        'Content-Length': String(file.size),
        'Content-Disposition': `${shown ? 'inline' : 'attachment'}; filename*=UTF-8''${name}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    console.error('[GET public/documents file] Error:', err);
    return refuse('Internal error', 500);
  }
}
