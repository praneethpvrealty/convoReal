import { NextRequest, NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { buildContactMergePatch, carriedOptOut } from '@/lib/contacts/merge';
import { optedBackInAfterRefusal } from '@/lib/contacts/merge-opt-in';
import { removeContactPhotos } from '@/lib/contacts/photo-storage';
import {
  MERGE_PHONE_MISMATCH,
  primaryPhonesDiffer,
} from '@/lib/contacts/phone-key';

const OPT_OUT_NOTES = {
  all: '. The merged contact had replied STOP to all messages, so automated messages to this contact are off.',
  alerts:
    '. The merged contact had opted out of alerts, so alerts and broadcasts to this contact are off.',
};

// POST /api/contacts/merge
// Body: { sourceId: string, targetId: string, confirmDifferentPhones?: boolean }
//
// Merges `source` into `target`:
//   1. Re-points conversations, notes, custom values, inquiries, appointments, todos, property shares, listing answers, journey entries, deals, likes, ratings, buyer portal links, page views, referrals, and owned listings → target
//   2. Safely merges tags, custom values, and inquiries without duplicate constraint errors
//   3. Merges preferences (budgets, ROI, interest areas, specifications, requirements)
//      and keeps one photo: the target's, or the source's when the target has none
//   4. Marks source as is_merged = true, sets merged_into_id = target, and
//      re-points contacts already merged into source at target
//   5. Inserts a merge log note on the target contact card
//   6. Writes a merge log entry
//
// Requires agent+ role. Both contacts must belong to the caller's account.

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRole('agent');
    const body = (await request.json()) as {
      sourceId?: string;
      targetId?: string;
      confirmDifferentPhones?: boolean;
    };

    const { sourceId, targetId, confirmDifferentPhones } = body;
    if (!sourceId || !targetId) {
      return NextResponse.json(
        { error: 'sourceId and targetId are required' },
        { status: 400 }
      );
    }
    if (sourceId === targetId) {
      return NextResponse.json(
        { error: 'Source and target must be different contacts' },
        { status: 400 }
      );
    }

    const admin = supabaseAdmin();

    // Verify both contacts belong to the caller's account and are not already merged
    const { data: contacts, error: fetchErr } = await admin
      .from('contacts')
      .select(
        'id, account_id, name, email, phone, secondary_phones, min_budget, max_budget, no_budget, min_roi, areas_of_interest, property_interests, source, classification, referrer, referrer_contact_id, is_merged, company, avatar_url, lead_temp, requirements, assigned_agent_id, assigned_team_id, do_not_contact, do_not_contact_at, do_not_contact_by, do_not_contact_reason, stop_asked_at, is_dead, dead_at, dead_reason, buyer_alerts_consent'
      )
      .in('id', [sourceId, targetId])
      .eq('account_id', ctx.accountId);

    if (fetchErr) throw fetchErr;
    if (!contacts || contacts.length !== 2) {
      return NextResponse.json(
        { error: 'One or both contacts not found in your account' },
        { status: 404 }
      );
    }

    const source = contacts.find((c) => c.id === sourceId)!;
    const target = contacts.find((c) => c.id === targetId)!;

    if (source.is_merged) {
      return NextResponse.json(
        { error: 'Source contact is already merged' },
        { status: 400 }
      );
    }
    if (target.is_merged) {
      return NextResponse.json(
        { error: 'The contact to keep is already merged' },
        { status: 400 }
      );
    }

    if (
      confirmDifferentPhones !== true &&
      primaryPhonesDiffer(source.phone, target.phone)
    ) {
      return NextResponse.json(
        {
          error:
            'These contacts have different WhatsApp numbers. Merge them only if both numbers belong to the same person.',
          code: MERGE_PHONE_MISMATCH,
        },
        { status: 409 }
      );
    }

    // Read before the conversations merge, while each START or STOP ALERTS
    // still belongs to the contact it was sent on.
    let optOut = carriedOptOut(source, target);
    if (
      optOut &&
      target.buyer_alerts_consent === 'granted' &&
      (await optedBackInAfterRefusal({
        db: admin,
        accountId: ctx.accountId,
        source,
        targetId,
      }))
    ) {
      optOut = null;
    }

    // ── 1. Re-point child rows from source → target ────────────────────────

    const { error: conversationMergeError } = await admin.rpc(
      'merge_contact_conversations',
      {
        p_account_id: ctx.accountId,
        p_source_contact_id: sourceId,
        p_target_contact_id: targetId,
      }
    );
    if (conversationMergeError) throw conversationMergeError;

    for (const mergeRecords of [
      'merge_contact_property_shares',
      'merge_contact_listing_feedback',
      'merge_contact_journey',
      'merge_contact_deals',
      'merge_contact_property_likes',
      'merge_contact_property_ratings',
      'merge_contact_buyer_links',
      'merge_contact_referrals',
    ] as const) {
      const { error } = await admin.rpc(mergeRecords, {
        p_account_id: ctx.accountId,
        p_source_contact_id: sourceId,
        p_target_contact_id: targetId,
      });
      if (error) throw error;
    }

    // Notes, appointments, and todos — always re-point safely
    await Promise.all([
      admin
        .from('contact_notes')
        .update({ contact_id: targetId })
        .eq('contact_id', sourceId),

      admin
        .from('appointments')
        .update({ contact_id: targetId })
        .eq('contact_id', sourceId),

      admin
        .from('todos')
        .update({ contact_id: targetId })
        .eq('contact_id', sourceId),
    ]);

    const { error: ownerMoveError } = await admin
      .from('properties')
      .update({ owner_contact_id: targetId })
      .eq('account_id', ctx.accountId)
      .eq('owner_contact_id', sourceId);
    if (ownerMoveError) throw ownerMoveError;

    // Tags — merge relations safely without duplicate key violation
    const { data: targetTags } = await admin
      .from('contact_tags')
      .select('tag_id')
      .eq('contact_id', targetId);

    const { data: sourceTags } = await admin
      .from('contact_tags')
      .select('tag_id')
      .eq('contact_id', sourceId);

    const targetTagIds = new Set((targetTags || []).map((t) => t.tag_id));
    const tagsToInsert = (sourceTags || [])
      .map((t) => t.tag_id)
      .filter((tagId) => !targetTagIds.has(tagId));

    if (tagsToInsert.length > 0) {
      await admin.from('contact_tags').insert(
        tagsToInsert.map((tagId) => ({
          contact_id: targetId,
          tag_id: tagId,
        }))
      );
    }
    await admin.from('contact_tags').delete().eq('contact_id', sourceId);

    // Custom Fields — merge values safely without duplicate key violation
    const { data: targetVals } = await admin
      .from('contact_custom_values')
      .select('field_id')
      .eq('contact_id', targetId);

    const { data: sourceVals } = await admin
      .from('contact_custom_values')
      .select('field_id, value, account_id')
      .eq('contact_id', sourceId);

    const targetFieldIds = new Set((targetVals || []).map((v) => v.field_id));
    const valsToInsert = (sourceVals || []).filter(
      (v) => !targetFieldIds.has(v.field_id)
    );

    if (valsToInsert.length > 0) {
      await admin.from('contact_custom_values').insert(
        valsToInsert.map((v) => ({
          contact_id: targetId,
          field_id: v.field_id,
          value: v.value,
          account_id: v.account_id || ctx.accountId,
        }))
      );
    }
    await admin
      .from('contact_custom_values')
      .delete()
      .eq('contact_id', sourceId);

    // Property Inquiries — merge relations safely without duplicate key violation
    const { data: targetInqs } = await admin
      .from('contact_property_inquiries')
      .select('property_id')
      .eq('contact_id', targetId);

    const { data: sourceInqs } = await admin
      .from('contact_property_inquiries')
      .select(
        'property_id, account_id, inquiry_source, inquiry_date, notes, created_at'
      )
      .eq('contact_id', sourceId);

    const targetPropIds = new Set((targetInqs || []).map((i) => i.property_id));
    const inqsToInsert = (sourceInqs || []).filter(
      (i) => !targetPropIds.has(i.property_id)
    );

    if (inqsToInsert.length > 0) {
      await admin.from('contact_property_inquiries').insert(
        inqsToInsert.map((i) => ({
          contact_id: targetId,
          property_id: i.property_id,
          account_id: i.account_id || ctx.accountId,
          inquiry_source: i.inquiry_source,
          inquiry_date: i.inquiry_date,
          notes: i.notes,
          created_at: i.created_at,
        }))
      );
    }
    await admin
      .from('contact_property_inquiries')
      .delete()
      .eq('contact_id', sourceId);

    const { data: sourceQuotes, error: sourceQuotesError } = await admin
      .from('property_buyer_quotes')
      .select('property_id, amount, created_by, created_at')
      .eq('account_id', ctx.accountId)
      .eq('contact_id', sourceId);
    if (sourceQuotesError) throw sourceQuotesError;
    if (sourceQuotes?.length) {
      const { error: quotesError } = await admin
        .from('property_buyer_quotes')
        .upsert(
          sourceQuotes.map((quote) => ({
            ...quote,
            account_id: ctx.accountId,
            contact_id: targetId,
          })),
          {
            onConflict: 'account_id,property_id,contact_id',
            ignoreDuplicates: true,
          }
        );
      if (quotesError) throw quotesError;
      const { error: quotesDeleteError } = await admin
        .from('property_buyer_quotes')
        .delete()
        .eq('account_id', ctx.accountId)
        .eq('contact_id', sourceId);
      if (quotesDeleteError) throw quotesDeleteError;
    }

    // ── 2. Fill gaps and merge preferences on target ───────────────────────
    const patch = buildContactMergePatch(
      source,
      target,
      new Date().toISOString(),
      optOut
    );
    const { error: patchError } = await admin
      .from('contacts')
      .update(patch)
      .eq('id', targetId)
      .eq('account_id', ctx.accountId);
    if (patchError) throw patchError;

    // After the patch: moved views can set off a WhatsApp check-in, so an
    // opt-out carried over from the duplicate must already be in place.
    const { error: viewsError } = await admin.rpc(
      'merge_contact_showcase_views',
      {
        p_account_id: ctx.accountId,
        p_source_contact_id: sourceId,
        p_target_contact_id: targetId,
      }
    );
    if (viewsError) throw viewsError;

    // ── 3. Soft-delete source ──────────────────────────────────────────────
    const { error: retireError } = await admin
      .from('contacts')
      .update({
        is_merged: true,
        merged_into_id: targetId,
        stop_asked_at: null,
        avatar_url: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', sourceId);
    if (retireError) throw retireError;
    // A retried merge finds the duplicate's photo already on the target.
    if (target.avatar_url && target.avatar_url !== source.avatar_url) {
      await removeContactPhotos(ctx.accountId, [source.avatar_url]);
    }

    await admin
      .from('contacts')
      .update({
        merged_into_id: targetId,
        updated_at: new Date().toISOString(),
      })
      .eq('account_id', ctx.accountId)
      .eq('merged_into_id', sourceId);

    // ── 4. Add system note on target contact detailing the merge ───────────
    const mergeDate = new Date().toLocaleDateString('en-IN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    await admin.from('contact_notes').insert({
      contact_id: targetId,
      user_id: ctx.userId,
      account_id: ctx.accountId,
      note_text: `Contacts got merged on - ${mergeDate}${optOut ? OPT_OUT_NOTES[optOut] : ''}`,
    });

    // ── 5. Write merge log ────────────────────────────────────────────────
    await admin.from('contact_merge_log').insert({
      account_id: ctx.accountId,
      merged_by: ctx.userId,
      source_id: sourceId,
      target_id: targetId,
      source_snapshot: source,
    });

    return NextResponse.json({ success: true, targetId });
  } catch (err) {
    return toErrorResponse(err);
  }
}
