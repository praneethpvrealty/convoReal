import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { isGrantLive, type ShareGrant } from '@/lib/inventory/share-grants';
import {
  MEMBER_SESSION_TTL_MS,
  grantMemberCookie,
  isGrantMemberSession,
  isMemberView,
  mintGrantMemberSession,
} from '@/lib/pulse/member-view';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

const GRANT_MEMBER_LIMIT = { limit: 30, windowMs: 60_000 };

type Context = { params: Promise<{ token: string }> };
type Grant = Pick<
  ShareGrant,
  'id' | 'account_id' | 'expires_at' | 'revoked_at'
>;

async function withGrant(
  request: Request,
  { params }: Context,
  answer: (grant: Grant) => Promise<NextResponse>
): Promise<NextResponse> {
  try {
    const { token } = await params;
    const ip =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      'unknown';
    const limit = await checkRateLimit(
      `shareGrantMember:${ip}`,
      GRANT_MEMBER_LIMIT
    );
    if (!limit.success) return rateLimitResponse(limit);
    if (!token || token.length < 20) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const { data, error } = await supabaseAdmin()
      .from('property_share_grants')
      .select('id, account_id, expires_at, revoked_at')
      .eq('token', token)
      .maybeSingle();
    if (error) throw error;
    const grant = data as Grant | null;
    if (!grant || !isGrantLive(grant)) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    return await answer(grant);
  } catch (err) {
    console.error('[public/share-grant member] Error:', err);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}

export async function GET(request: Request, context: Context) {
  return withGrant(request, context, async (grant) => {
    const session = (await cookies()).get(grantMemberCookie(grant.id))?.value;
    return NextResponse.json({
      data: { remembered: isGrantMemberSession(grant.id, session) },
    });
  });
}

export async function POST(request: Request, context: Context) {
  return withGrant(request, context, async (grant) => {
    const body = (await request.json().catch(() => null)) as {
      member?: unknown;
    } | null;
    if (!isMemberView(grant.account_id, body?.member)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const response = new NextResponse(null, { status: 204 });
    response.cookies.set(
      grantMemberCookie(grant.id),
      mintGrantMemberSession(grant.id),
      {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: MEMBER_SESSION_TTL_MS / 1000,
      }
    );
    return response;
  });
}
