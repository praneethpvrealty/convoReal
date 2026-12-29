import { NextResponse } from 'next/server';

import { toErrorResponse, UserFacingError } from '@/lib/auth/account';
import { requirePlatformAdmin } from '@/lib/auth/platform-admin';
import {
  closeListingFiles,
  HELD_FILE_COLUMNS,
  type HeldListing,
  openFiles,
  reopenListingFiles,
} from '@/lib/moderation/held-files';
import { isUuid } from '@/lib/moderation/reports';
import { reportReasonLabel } from '@/lib/moderation/report-reasons';
import { supabaseAdmin } from '@/lib/supabase/admin';

const REPORT_COLUMNS =
  'id, reference, target_type, target_id, reason, details, content_snapshot, account_id, author_account_id, reporter_account_id, reporter_email, status, resolution_note, handled_at, created_at';

const RESOLVED = { resolve: 'actioned', dismiss: 'dismissed' } as const;

type ReportAction = 'review' | 'hide' | 'restore' | keyof typeof RESOLVED;

const ACTIONS: ReportAction[] = [
  'review',
  'hide',
  'restore',
  'resolve',
  'dismiss',
];

export async function GET() {
  try {
    await requirePlatformAdmin();
    const admin = supabaseAdmin();
    const { data: reports, error } = await admin
      .from('content_reports')
      .select(REPORT_COLUMNS)
      .order('created_at', { ascending: false })
      .limit(300);
    if (error) throw error;

    const rows = reports ?? [];
    const accountIds = [
      ...new Set(
        rows.flatMap((row) =>
          [
            row.account_id,
            row.author_account_id,
            row.reporter_account_id,
          ].filter((id): id is string => Boolean(id))
        )
      ),
    ];
    const propertyIds = [
      ...new Set(
        rows
          .filter((row) => row.target_type === 'property')
          .map((row) => row.target_id as string)
      ),
    ];
    const names = new Map<string, string>();
    for (let i = 0; i < accountIds.length; i += 100) {
      const { data, error: accountsError } = await admin
        .from('accounts')
        .select('id, name')
        .in('id', accountIds.slice(i, i + 100));
      if (accountsError) throw accountsError;
      for (const row of data ?? []) names.set(row.id, row.name);
    }
    const held = new Map<string, number>();
    for (let i = 0; i < propertyIds.length; i += 100) {
      const { data, error: propertiesError } = await admin
        .from('properties')
        .select(HELD_FILE_COLUMNS)
        .in('id', propertyIds.slice(i, i + 100))
        .not('moderation_hold_at', 'is', null);
      if (propertiesError) throw propertiesError;
      for (const row of (data ?? []) as unknown as HeldListing[]) {
        held.set(row.id, openFiles(row).length);
      }
    }

    return NextResponse.json({
      data: rows.map((row) => ({
        ...row,
        account_name: names.get(row.account_id) ?? null,
        author_name: names.get(row.author_account_id ?? '') ?? null,
        reporter_name: names.get(row.reporter_account_id ?? '') ?? null,
        hidden: row.target_type === 'property' && held.has(row.target_id),
        open_files:
          row.target_type === 'property' ? (held.get(row.target_id) ?? 0) : 0,
      })),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

async function heldListing(propertyId: string): Promise<HeldListing> {
  const { data, error } = await supabaseAdmin()
    .from('properties')
    .select(HELD_FILE_COLUMNS)
    .eq('id', propertyId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new UserFacingError('That listing has been deleted', 404);
  return data as unknown as HeldListing;
}

async function hideListing(propertyId: string, reason: string): Promise<void> {
  const admin = supabaseAdmin();
  const now = new Date().toISOString();
  const { data, error } = await admin
    .from('properties')
    .update({
      moderation_hold_at: now,
      moderation_hold_reason: reason,
      is_published: false,
    })
    .eq('id', propertyId)
    .select('id');
  if (error) throw error;
  if (!data?.length) {
    throw new UserFacingError('That listing has been deleted', 404);
  }
  const { error: grantsError } = await admin
    .from('property_share_grants')
    .update({ revoked_at: now })
    .eq('property_id', propertyId)
    .is('revoked_at', null);
  if (grantsError) throw grantsError;

  const open = await closeListingFiles(admin, await heldListing(propertyId));
  if (open > 0) {
    throw new UserFacingError(
      `The listing is hidden, but ${open} of its files can still be opened. Close its files again.`,
      502
    );
  }
}

async function liftHold(propertyId: string): Promise<void> {
  const admin = supabaseAdmin();
  const closed = await reopenListingFiles(admin, await heldListing(propertyId));
  if (closed > 0) {
    throw new UserFacingError(
      `${closed} files could not be put back, so the listing is still hidden. Try again.`,
      502
    );
  }
  const { error } = await admin
    .from('properties')
    .update({ moderation_hold_at: null, moderation_hold_reason: null })
    .eq('id', propertyId);
  if (error) throw error;
}

export async function PATCH(request: Request) {
  try {
    const { userId } = await requirePlatformAdmin();
    const body = (await request.json().catch(() => null)) as {
      id?: unknown;
      action?: unknown;
      note?: unknown;
    } | null;
    if (!isUuid(body?.id)) throw new UserFacingError('Missing report id');
    const action = ACTIONS.find((value) => value === body.action);
    if (!action) throw new UserFacingError('Unknown action');
    const note =
      typeof body.note === 'string' ? body.note.trim().slice(0, 1000) : '';
    if ((action === 'resolve' || action === 'dismiss') && !note) {
      throw new UserFacingError('Write a note on what was decided');
    }

    const admin = supabaseAdmin();
    const { data: report, error } = await admin
      .from('content_reports')
      .select('id, target_type, target_id, reason')
      .eq('id', body.id)
      .maybeSingle();
    if (error) throw error;
    if (!report) throw new UserFacingError('Report not found', 404);

    if (action === 'hide' || action === 'restore') {
      if (report.target_type !== 'property') {
        throw new UserFacingError('Only a listing can be hidden');
      }
      const propertyId = report.target_id as string;
      if (action === 'hide') {
        await hideListing(
          propertyId,
          reportReasonLabel(report.reason as string)
        );
      } else {
        await liftHold(propertyId);
      }
    }

    const resolved = action === 'resolve' || action === 'dismiss';
    const { error: updateError } = await admin
      .from('content_reports')
      .update({
        status: resolved ? RESOLVED[action] : 'reviewing',
        handled_by: userId,
        handled_at: new Date().toISOString(),
        ...(resolved ? { resolution_note: note } : {}),
      })
      .eq('id', report.id);
    if (updateError) throw updateError;
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    return toErrorResponse(err);
  }
}
