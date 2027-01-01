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
    const holds = new Map<string, { at: string; openFiles: number }>();
    for (let i = 0; i < propertyIds.length; i += 100) {
      const { data, error: propertiesError } = await admin
        .from('properties')
        .select(HELD_FILE_COLUMNS)
        .in('id', propertyIds.slice(i, i + 100))
        .not('moderation_hold_at', 'is', null);
      if (propertiesError) throw propertiesError;
      for (const row of (data ?? []) as unknown as HeldListing[]) {
        holds.set(row.id, {
          at: row.moderation_hold_at!,
          openFiles: openFiles(row).length,
        });
      }
    }

    return NextResponse.json({
      data: rows.map((row) => {
        const hold =
          row.target_type === 'property' ? holds.get(row.target_id) : undefined;
        return {
          ...row,
          account_name: names.get(row.account_id) ?? null,
          author_name: names.get(row.author_account_id ?? '') ?? null,
          reporter_name: names.get(row.reporter_account_id ?? '') ?? null,
          hidden: Boolean(hold),
          hold_at: hold?.at ?? null,
          open_files: hold?.openFiles ?? 0,
        };
      }),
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
  const { error } = await admin.rpc('place_moderation_hold', {
    p_property_id: propertyId,
    p_reason: reason,
  });
  if (error) {
    console.error('[content-reports] hold failed:', error);
    throw new UserFacingError(
      'The listing could not be hidden and may still be public. Try again.',
      502
    );
  }

  const open = await closeListingFiles(admin, await heldListing(propertyId));
  if (open > 0) {
    throw new UserFacingError(
      `The listing is hidden, but ${open} of its files can still be opened. Close its files again.`,
      502
    );
  }
}

const HIDDEN_AGAIN =
  'This listing was hidden again after you opened this page, so it is still hidden. Check its reports before you lift the hold.';

/** Lifts only the hold the staff member was looking at. When it stays, for
 *  whatever reason, the files go back to where a hidden listing keeps them. */
async function liftHold(propertyId: string, holdAt: string): Promise<void> {
  const admin = supabaseAdmin();
  const listing = await heldListing(propertyId);
  if (!listing.moderation_hold_at) return;
  if (listing.moderation_hold_at !== holdAt) {
    throw new UserFacingError(HIDDEN_AGAIN, 409);
  }
  const stuck = await reopenListingFiles(admin, listing);
  let failure: unknown = new UserFacingError(
    `${stuck} files could not be put back, so the listing is still hidden. Try again.`,
    502
  );
  if (stuck === 0) {
    const { data: lifted, error } = await admin
      .from('properties')
      .update({ moderation_hold_at: null, moderation_hold_reason: null })
      .eq('id', propertyId)
      .eq('moderation_hold_at', holdAt)
      .select('id');
    if (lifted?.length) return;
    failure = error ?? new UserFacingError(HIDDEN_AGAIN, 409);
  }

  const current = await heldListing(propertyId);
  if (!current.moderation_hold_at) return;
  const open = await closeListingFiles(admin, current);
  if (open > 0) {
    throw new UserFacingError(
      `The listing is still hidden, but ${open} of its files can be opened. Close its files again.`,
      502
    );
  }
  throw failure;
}

export async function PATCH(request: Request) {
  try {
    const { userId } = await requirePlatformAdmin();
    const body = (await request.json().catch(() => null)) as {
      id?: unknown;
      action?: unknown;
      note?: unknown;
      hold_at?: unknown;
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
        if (typeof body.hold_at !== 'string') {
          throw new UserFacingError('Reload the reports and try again');
        }
        await liftHold(propertyId, body.hold_at);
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
