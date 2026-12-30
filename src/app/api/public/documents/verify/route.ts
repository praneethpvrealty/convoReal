import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { documentFileLinks } from '@/lib/documents/file-links';
import { trackDocumentView } from '@/lib/documents/track-view';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { archivedWorkspaceResponse } from '@/lib/showcase/archived-workspace';

function getClientIp(request: Request): string {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  const xri = request.headers.get('x-real-ip');
  if (xri) return xri.trim();
  return 'unknown';
}

function passwordMatches(stored: string, supplied: string): boolean {
  const a = Buffer.from(stored);
  const b = Buffer.from(supplied);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const DOC_VERIFY_LIMIT = { limit: 8, windowMs: 60_000 };

// All addresses together, for as long as a link lasts: eight a minute alone
// gets through every four-digit password before the link expires.
const DOC_LINK_LIMIT = { limit: 50, windowMs: 48 * 60 * 60_000 };

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    if (!body) {
      return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
    }

    const { token, password } = body;

    if (!token || !password) {
      return NextResponse.json(
        { error: 'Token and password are required' },
        { status: 400 }
      );
    }

    const rate = await checkRateLimit(
      `doc-verify:${token}:${getClientIp(request)}`,
      DOC_VERIFY_LIMIT
    );
    if (!rate.success) return rateLimitResponse(rate);

    const admin = supabaseAdmin();
    // Look up doc request by share token
    const { data: docRequest, error } = await admin
      .from('property_document_requests')
      .select(
        '*, property:properties(id, account_id, moderation_hold_at, title, property_code, documents, type, floor_plans)'
      )
      .eq('share_token', token)
      .maybeSingle();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const property = docRequest?.property as any;
    if (
      error ||
      !docRequest ||
      property?.account_id !== docRequest.account_id ||
      property.moderation_hold_at
    ) {
      return NextResponse.json(
        { error: 'Invalid share link' },
        { status: 404 }
      );
    }

    const archived = await archivedWorkspaceResponse(
      admin,
      docRequest.account_id
    );
    if (archived) return archived;

    if (docRequest.status !== 'approved') {
      return NextResponse.json(
        { error: 'This link is not approved' },
        { status: 403 }
      );
    }

    // Check expiry
    const expiresAt = docRequest.share_token_expires_at
      ? new Date(docRequest.share_token_expires_at)
      : null;
    const isExpired = !expiresAt || new Date() > expiresAt;
    if (isExpired) {
      return NextResponse.json(
        { error: 'This link has expired' },
        { status: 410 }
      );
    }

    const attempts = await checkRateLimit(
      `doc-verify-link:${docRequest.id}`,
      DOC_LINK_LIMIT
    );
    if (!attempts.success) {
      return NextResponse.json(
        {
          error:
            'This link has been tried too many times. Ask the agent for a new link.',
        },
        { status: 429 }
      );
    }

    // Verify password
    const storedPassword = docRequest.access_password?.trim();
    if (!storedPassword || !passwordMatches(storedPassword, password.trim())) {
      return NextResponse.json(
        { error: 'Incorrect password' },
        { status: 401 }
      );
    }

    // Best-effort: never let view tracking block the recipient's access.
    void trackDocumentView(admin, {
      id: docRequest.id,
      account_id: docRequest.account_id,
      requester_phone: docRequest.requester_phone,
      viewed_at: docRequest.viewed_at,
      view_count: docRequest.view_count ?? 0,
      last_viewed_at: docRequest.last_viewed_at,
    });

    return NextResponse.json({
      success: true,
      documents: documentFileLinks(token, docRequest, property),
    });
  } catch (err) {
    console.error('[POST /api/public/documents/verify] Error:', err);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
