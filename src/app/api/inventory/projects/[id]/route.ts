import { NextResponse } from 'next/server';
import { requireWriteRole, toErrorResponse } from '@/lib/auth/account';
import {
  projectDraftPayload,
  toProjectDraft,
} from '@/lib/projects/project-draft';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RouteParams = { params: Promise<{ id: string }> };

export async function PUT(request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const ctx = await requireWriteRole('agent');

    const limit = await checkRateLimit(
      `agent:updateProject:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    if (!UUID.test(id)) {
      return NextResponse.json(
        { error: 'That project could not be found.' },
        { status: 404 }
      );
    }

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body) {
      return NextResponse.json(
        { error: 'Invalid request body' },
        { status: 400 }
      );
    }

    const result = projectDraftPayload(toProjectDraft(body));
    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }

    const { data, error } = await ctx.supabase
      .from('projects')
      .update(result.payload)
      .eq('account_id', ctx.accountId)
      .eq('id', id)
      .select('*');
    if (error) throw error;
    const project = data?.[0];
    if (!project) {
      return NextResponse.json(
        { error: 'That project could not be found.' },
        { status: 404 }
      );
    }

    return NextResponse.json({ data: { project } });
  } catch (err) {
    return toErrorResponse(err);
  }
}
