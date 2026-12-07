import { NextResponse } from 'next/server';
import { requireWriteRole, toErrorResponse } from '@/lib/auth/account';
import { availableProjectSlug } from '@/lib/inventory/projects';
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

export async function POST(request: Request) {
  try {
    const ctx = await requireWriteRole('agent');

    const limit = await checkRateLimit(
      `agent:createProject:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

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

    const result = projectDraftPayload(toProjectDraft(body));
    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }

    const propertyId =
      typeof body.property_id === 'string' ? body.property_id : null;
    if (propertyId && !UUID.test(propertyId)) {
      return NextResponse.json(
        { error: 'That listing could not be found.' },
        { status: 400 }
      );
    }

    let pin: { latitude: number | null; longitude: number | null } = {
      latitude: null,
      longitude: null,
    };
    if (propertyId) {
      const { data: listing, error } = await ctx.supabase
        .from('properties')
        .select('id, latitude, longitude')
        .eq('account_id', ctx.accountId)
        .eq('id', propertyId)
        .maybeSingle();
      if (error) throw error;
      if (!listing) {
        return NextResponse.json(
          { error: 'That listing could not be found.' },
          { status: 404 }
        );
      }
      pin = {
        latitude: listing.latitude ?? null,
        longitude: listing.longitude ?? null,
      };
    }

    const slug = await availableProjectSlug(
      ctx.supabase,
      ctx.accountId,
      result.payload.name
    );
    const { data: project, error: insertError } = await ctx.supabase
      .from('projects')
      .insert({
        ...result.payload,
        ...pin,
        account_id: ctx.accountId,
        slug,
        created_by: ctx.userId,
      })
      .select('*')
      .single();
    if (insertError) throw insertError;

    let attached = false;
    if (propertyId) {
      const { data: moved, error: attachError } = await ctx.supabase
        .from('properties')
        .update({ project_id: project.id })
        .eq('account_id', ctx.accountId)
        .eq('id', propertyId)
        .select('id');
      if (attachError) {
        console.error(
          '[POST /api/inventory/projects] attach failed:',
          attachError.message
        );
      }
      attached = !attachError && (moved?.length ?? 0) > 0;
    }

    return NextResponse.json({ data: { project, attached } }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
