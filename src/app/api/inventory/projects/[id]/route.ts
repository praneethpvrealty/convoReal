import { NextResponse } from 'next/server';
import { requireWriteRole, toErrorResponse } from '@/lib/auth/account';
import {
  projectDraftPayload,
  toProjectDraft,
  withPrimaryReraNumber,
} from '@/lib/projects/project-draft';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RouteParams = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: RouteParams) {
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
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { error: 'Invalid request body' },
        { status: 400 }
      );
    }

    const draft = toProjectDraft(body);
    const result = projectDraftPayload(
      'name' in body ? draft : { ...draft, name: 'unchanged' }
    );
    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    const reraSent = 'rera_number' in body || 'rera_registrations' in body;
    const changes: Record<string, unknown> = Object.fromEntries(
      Object.entries(result.payload).filter(([key]) =>
        key === 'rera_number' || key === 'rera_registrations'
          ? reraSent
          : key in body
      )
    );
    if ('rera_number' in body && !('rera_registrations' in body)) {
      const { data: current, error: readError } = await ctx.supabase
        .from('projects')
        .select('rera_registrations')
        .eq('account_id', ctx.accountId)
        .eq('id', id)
        .maybeSingle();
      if (readError) throw readError;
      if (!current) {
        return NextResponse.json(
          { error: 'That project could not be found.' },
          { status: 404 }
        );
      }
      const registrations = withPrimaryReraNumber(
        current.rera_registrations,
        body.rera_number
      );
      changes.rera_registrations = registrations;
      changes.rera_number = registrations[0]?.number ?? null;
    }
    if (Object.keys(changes).length === 0) {
      return NextResponse.json(
        { error: 'Nothing to change.' },
        { status: 400 }
      );
    }

    const { data, error } = await ctx.supabase
      .from('projects')
      .update(changes)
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
