import { NextRequest, NextResponse } from 'next/server';
import { toErrorResponse } from '@/lib/auth/account';
import { requirePlatformAdmin } from '@/lib/auth/platform-admin';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  attemptSource,
  funnelSince,
  parseFunnelWindow,
  rankSources,
  type FunnelAttempt,
  type FunnelSourceRow,
} from '@/lib/admin/signup-funnel';

const RECENT_LIMIT = 50;

interface AttemptRow {
  id: string;
  stage: FunnelAttempt['stage'];
  gate: string;
  email: string | null;
  error_message: string | null;
  utm_source: string | null;
  source_host: string | null;
  created_at: string;
}

export async function GET(request: NextRequest) {
  try {
    await requirePlatformAdmin();
  } catch (err) {
    return toErrorResponse(err);
  }

  const window = parseFunnelWindow(request.nextUrl.searchParams.get('days'));
  const since = funnelSince(window, new Date());
  const admin = supabaseAdmin();

  let recentQuery = admin
    .from('signup_attempts')
    .select(
      'id, stage, gate, email, error_message, utm_source, source_host, created_at'
    )
    .in('stage', ['submitted', 'failed', 'succeeded'])
    .order('created_at', { ascending: false })
    .limit(RECENT_LIMIT);
  if (since) recentQuery = recentQuery.gte('created_at', since);

  const [funnel, recent] = await Promise.all([
    admin.rpc('admin_signup_funnel', { p_since: since }),
    recentQuery,
  ]);

  if (funnel.error || recent.error) {
    console.error(
      '[GET /api/admin/signup-funnel] fetch error:',
      funnel.error ?? recent.error
    );
    return NextResponse.json(
      { error: 'Failed to load the sign-up funnel' },
      { status: 500 }
    );
  }

  const sources: FunnelSourceRow[] = (
    (funnel.data ?? []) as FunnelSourceRow[]
  ).map((row) => ({
    source: row.source,
    medium: row.medium,
    campaign: row.campaign,
    landed: Number(row.landed),
    submitted: Number(row.submitted),
    failed: Number(row.failed),
    succeeded: Number(row.succeeded),
  }));

  const attempts: FunnelAttempt[] = ((recent.data ?? []) as AttemptRow[]).map(
    (row) => ({
      id: row.id,
      stage: row.stage,
      gate: row.gate,
      email: row.email,
      errorMessage: row.error_message,
      source: attemptSource(row),
      createdAt: row.created_at,
    })
  );

  return NextResponse.json({
    data: { window, sources: rankSources(sources), attempts },
  });
}
