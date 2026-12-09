import { NextResponse } from 'next/server';
import {
  requireRole,
  requireWriteRole,
  toErrorResponse,
} from '@/lib/auth/account';
import {
  buildProjectShareMessage,
  type ProjectShareStatusRow,
} from '@/lib/projects/project-share';
import {
  loadProjectSharePackage,
  logPersonalProjectShare,
  logProjectListingsShared,
  recordProjectShare,
  sendProjectToContact,
} from '@/lib/projects/project-share-send';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import type { Project } from '@/types';

export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RouteParams = { params: Promise<{ id: string }> };

const notFound = (what: string) =>
  NextResponse.json(
    { error: `That ${what} could not be found.` },
    { status: 404 }
  );

export async function GET(_request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const ctx = await requireRole('viewer');
    if (!UUID.test(id)) return notFound('project');

    const { data: project, error: projectError } = await ctx.supabase
      .from('projects')
      .select('*')
      .eq('account_id', ctx.accountId)
      .eq('id', id)
      .maybeSingle();
    if (projectError) throw projectError;
    if (!project) return notFound('project');

    const [pack, status, totals] = await Promise.all([
      loadProjectSharePackage(ctx.supabase, ctx.accountId, id),
      ctx.supabase.rpc('project_share_status', {
        p_account_id: ctx.accountId,
        p_project_id: id,
      }),
      ctx.supabase.rpc('project_share_totals', {
        p_account_id: ctx.accountId,
        p_project_id: id,
      }),
    ]);
    if (status.error || totals.error) {
      console.error(
        '[project-share] status read failed:',
        (status.error ?? totals.error)?.message
      );
    }
    const total = (totals.error ? [] : (totals.data ?? []))[0] as
      { shared: number; opened: number; listing_views: number } | undefined;

    return NextResponse.json({
      data: {
        message: buildProjectShareMessage({
          project: project as Project,
          units: pack.units,
          showcaseBaseUrl: pack.showcaseBase,
        }),
        ...(totals.error
          ? {}
          : {
              totals: {
                shared: Number(total?.shared) || 0,
                opened: Number(total?.opened) || 0,
                listingViews: Number(total?.listing_views) || 0,
              },
            }),
        shares: (
          (status.error ? [] : (status.data ?? [])) as ProjectShareStatusRow[]
        ).map((row) => ({
          ...row,
          opens: Number(row.opens) || 0,
          listing_views: Number(row.listing_views) || 0,
        })),
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request, { params }: RouteParams) {
  let ctx: Awaited<ReturnType<typeof requireWriteRole>>;
  let id: string;
  try {
    ({ id } = await params);
    ctx = await requireWriteRole('agent');
  } catch (err) {
    return toErrorResponse(err);
  }

  try {
    const limit = await checkRateLimit(
      `share-project:${ctx.userId}`,
      RATE_LIMITS.send
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as {
      contact_id?: unknown;
      channel?: unknown;
      confirm?: unknown;
    } | null;
    const contactId =
      typeof body?.contact_id === 'string' ? body.contact_id : '';
    const channel =
      body?.channel === 'business' || body?.channel === 'personal'
        ? body.channel
        : null;
    if (!UUID.test(contactId) || !channel) {
      return NextResponse.json(
        { error: 'contact_id and channel are required' },
        { status: 400 }
      );
    }
    if (!UUID.test(id)) return notFound('project');

    const [projectRes, contactRes] = await Promise.all([
      ctx.supabase
        .from('projects')
        .select('*')
        .eq('account_id', ctx.accountId)
        .eq('id', id)
        .maybeSingle(),
      ctx.supabase
        .from('contacts')
        .select('id, name, phone')
        .eq('account_id', ctx.accountId)
        .eq('id', contactId)
        .maybeSingle(),
    ]);
    if (projectRes.error) throw projectRes.error;
    if (contactRes.error) throw contactRes.error;
    if (!projectRes.data) return notFound('project');
    if (!contactRes.data) return notFound('contact');

    const project = projectRes.data as Project;
    const contact = contactRes.data as {
      id: string;
      name: string | null;
      phone: string | null;
    };
    const pack = await loadProjectSharePackage(ctx.supabase, ctx.accountId, id);

    if (channel === 'personal') {
      if (!contact.phone?.replace(/\D/g, '')) {
        return NextResponse.json(
          { error: 'This contact has no phone number.' },
          { status: 400 }
        );
      }
      if (body?.confirm !== true) {
        return NextResponse.json({
          data: {
            sent: true,
            delivery: 'personal',
            recorded: false,
            phone: contact.phone,
            message: buildProjectShareMessage({
              project,
              units: pack.units,
              showcaseBaseUrl: pack.showcaseBase,
              recipient: contact,
            }),
          },
        });
      }
      const recorded = await recordProjectShare(ctx.supabase, {
        accountId: ctx.accountId,
        projectId: id,
        contactId,
        channel,
      });
      await logProjectListingsShared({
        db: ctx.supabase,
        accountId: ctx.accountId,
        userId: ctx.userId,
        contactId,
        units: pack.units,
      });
      await logPersonalProjectShare({
        db: ctx.supabase,
        accountId: ctx.accountId,
        userId: ctx.userId,
        contactId,
        project,
      }).catch((err) =>
        console.error('[project-share] personal note failed:', err)
      );
      return NextResponse.json({
        data: { sent: true, delivery: 'personal', recorded },
      });
    }

    const result = await sendProjectToContact({
      db: ctx.supabase,
      accountId: ctx.accountId,
      userId: ctx.userId,
      contact,
      project,
      pack,
    });
    if (!result.sent) {
      return NextResponse.json({
        data: { sent: false, error: result.error ?? 'Could not send.' },
      });
    }
    const recorded = await recordProjectShare(ctx.supabase, {
      accountId: ctx.accountId,
      projectId: id,
      contactId,
      channel,
    });
    if (result.delivery === 'free_text') {
      await logProjectListingsShared({
        db: ctx.supabase,
        accountId: ctx.accountId,
        userId: ctx.userId,
        contactId,
        units: pack.units,
      });
    }
    return NextResponse.json({
      data: { sent: true, delivery: result.delivery, recorded },
    });
  } catch (err) {
    console.error('[project-share] failed:', err);
    return NextResponse.json(
      { error: 'Could not share this project. Try again.' },
      { status: 500 }
    );
  }
}
