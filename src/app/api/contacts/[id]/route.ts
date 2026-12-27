import { NextRequest, NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { sanitizeAreasGeo } from '@/lib/contacts/area-geo';
import { sanitizeAreaList } from '@/lib/contacts/area-fragments';
import { sanitizeListingTypes } from '@/lib/ai/preference-extraction';
import { isUpdateChannel } from '@/lib/voice/announcements';
import { budgetRangeError } from '@/lib/contacts/budget-amount';
import { removeContactPhotos } from '@/lib/contacts/photo-storage';

// PUT /api/contacts/[id] — update a contact with tags, notes, and property links
// in a single server-side call (replaces multi-step client writes in contact-form.tsx).
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('agent');
    const { id: contactId } = await params;

    const limit = await checkRateLimit(
      `agent:updateContact:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = await request.json().catch(() => null);
    if (!body) {
      return NextResponse.json(
        { error: 'Invalid request body' },
        { status: 400 }
      );
    }

    const {
      name,
      salutation,
      second_name,
      name_tag,
      phone,
      secondary_phones,
      email,
      company,
      classification,
      lead_temp,
      last_inquired_property_id,
      referrer,
      referrer_contact_id,
      min_budget,
      max_budget,
      no_budget,
      pref_listing_types,
      areas_of_interest,
      areas_of_interest_geo,
      pref_areas,
      pref_budget_min,
      pref_budget_max,
      property_interests,
      min_roi,
      requires_tenanted,
      source,
      dob,
      feedback_status,
      strict_area_match,
      projects_of_interest,
      strict_project_match,
      preferred_update_channel,
      // Related entities
      tag_ids,
      note_text,
      recent_note_id,
      property_ids,
    } = body;

    // Validation — a contact needs one way to be reached, not
    // specifically a number: company mailboxes arrive email-only
    // (migration 253).
    const phoneValue = typeof phone === 'string' ? phone.trim() || null : null;
    const emailValue = typeof email === 'string' ? email.trim() || null : null;
    if (!phoneValue && !emailValue) {
      return NextResponse.json(
        { error: "'phone' or 'email' is required" },
        { status: 400 }
      );
    }

    const fieldsToSave = {
      name: typeof name === 'string' ? name.trim() || null : null,
      salutation:
        salutation === 'Mr.' || salutation === 'Mrs.' ? salutation : null,
      second_name:
        typeof second_name === 'string' ? second_name.trim() || null : null,
      name_tag: typeof name_tag === 'string' ? name_tag.trim() || null : null,
      phone: phoneValue,
      secondary_phones: Array.isArray(secondary_phones)
        ? secondary_phones
            .filter(
              (p: unknown) => typeof p === 'string' && p.trim().length > 0
            )
            .map((p: string) => p.trim())
        : [],
      email: emailValue,
      company: typeof company === 'string' ? company.trim() || null : null,
      classification:
        typeof classification === 'string' ? classification : 'Buyer',
      lead_temp: typeof lead_temp === 'string' ? lead_temp || null : null,
      last_inquired_property_id:
        typeof last_inquired_property_id === 'string'
          ? last_inquired_property_id || null
          : null,
      referrer: typeof referrer === 'string' ? referrer.trim() || null : null,
      referrer_contact_id:
        typeof referrer_contact_id === 'string'
          ? referrer_contact_id || null
          : null,
      min_budget: typeof min_budget === 'number' ? min_budget : null,
      max_budget: typeof max_budget === 'number' ? max_budget : null,
      no_budget: typeof no_budget === 'boolean' ? no_budget : false,
      pref_listing_types: sanitizeListingTypes(pref_listing_types),
      areas_of_interest: Array.isArray(areas_of_interest)
        ? sanitizeAreaList(areas_of_interest)
        : [],
      areas_of_interest_geo: sanitizeAreasGeo(areas_of_interest_geo),
      ...(Array.isArray(pref_areas)
        ? { pref_areas: sanitizeAreaList(pref_areas) }
        : {}),
      ...(pref_budget_min === null ? { pref_budget_min: null } : {}),
      ...(pref_budget_max === null ? { pref_budget_max: null } : {}),
      property_interests: Array.isArray(property_interests)
        ? property_interests
        : [],
      min_roi: typeof min_roi === 'number' ? min_roi : null,
      requires_tenanted:
        typeof requires_tenanted === 'boolean' ? requires_tenanted : null,
      source: typeof source === 'string' ? source.trim() || null : null,
      dob: typeof dob === 'string' && dob.trim() ? dob.trim() : null,
      feedback_status:
        typeof feedback_status === 'string' ? feedback_status : 'not_requested',
      strict_area_match:
        typeof strict_area_match === 'boolean' ? strict_area_match : false,
      projects_of_interest: Array.isArray(projects_of_interest)
        ? projects_of_interest
        : [],
      strict_project_match:
        typeof strict_project_match === 'boolean'
          ? strict_project_match
          : false,
      preferred_update_channel: isUpdateChannel(preferred_update_channel)
        ? preferred_update_channel
        : null,
      updated_at: new Date().toISOString(),
    };

    const budgetError = fieldsToSave.no_budget
      ? null
      : budgetRangeError(fieldsToSave.min_budget, fieldsToSave.max_budget);
    if (budgetError) {
      return NextResponse.json(
        { error: budgetError, code: 'BUDGET_RANGE' },
        { status: 400 }
      );
    }

    // Step 1: Update the contact row
    const { data: updated, error: updateErr } = await ctx.supabase
      .from('contacts')
      .update(fieldsToSave)
      .eq('id', contactId)
      .select('id');

    if (!updateErr && !updated?.length) {
      return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    }

    if (updateErr) {
      if (updateErr.code === '23505') {
        return NextResponse.json(
          {
            error: `A contact named "${fieldsToSave.name} ${fieldsToSave.second_name}" already exists. Use a different second name to tell them apart.`,
            code: 'DUPLICATE_FULL_NAME',
          },
          { status: 409 }
        );
      }
      console.error('[PUT /api/contacts/[id]] Update error:', updateErr);
      return NextResponse.json(
        { error: updateErr.message ?? 'Failed to update contact' },
        { status: 500 }
      );
    }

    // Step 2: Sync tags — delete old, insert new. A contact with no tags
    // yet deletes zero rows, which is the normal path here rather than a
    // refusal worth reporting.
    await ctx.supabase
      .from('contact_tags')
      // eslint-disable-next-line convoreal/supabase-write-guard
      .delete()
      .eq('contact_id', contactId);

    const tagIds = Array.isArray(tag_ids)
      ? tag_ids.filter((id: unknown) => typeof id === 'string')
      : [];
    if (tagIds.length > 0) {
      const tagRows = tagIds.map((tag_id: string) => ({
        contact_id: contactId,
        tag_id,
      }));
      const { error: tagErr } = await ctx.supabase
        .from('contact_tags')
        .insert(tagRows);
      if (tagErr) {
        console.error('[PUT /api/contacts/[id]] Tag sync error:', tagErr);
      }
    }

    // Step 3: Upsert/delete note
    const noteStr = typeof note_text === 'string' ? note_text.trim() : '';
    const noteId = typeof recent_note_id === 'string' ? recent_note_id : null;

    if (noteId) {
      if (noteStr) {
        const { data: noteRows, error: noteErr } = await ctx.supabase
          .from('contact_notes')
          .update({ note_text: noteStr })
          .eq('id', noteId)
          .select('id');
        if (noteErr || !noteRows?.length) {
          console.error(
            '[PUT /api/contacts/[id]] Note update error:',
            noteErr ?? 'note no longer there'
          );
        }
      } else {
        // Clearing the note text drops the row; if it is already gone
        // there is nothing to report.
        await ctx.supabase
          .from('contact_notes')
          // eslint-disable-next-line convoreal/supabase-write-guard
          .delete()
          .eq('id', noteId);
      }
    } else if (noteStr) {
      const { error: noteErr } = await ctx.supabase
        .from('contact_notes')
        .insert({
          contact_id: contactId,
          user_id: ctx.userId,
          account_id: ctx.accountId,
          note_text: noteStr,
        });
      if (noteErr) {
        console.error('[PUT /api/contacts/[id]] Note insert error:', noteErr);
      }
    }

    // Step 4: Sync properties (owner_contact_id)
    const cls = typeof classification === 'string' ? classification : '';
    if (
      Array.isArray(property_ids) &&
      [
        'Buyer',
        'Seller',
        'Agent',
        'Developer',
        'Owner',
        'Owner & Buyer',
      ].includes(cls)
    ) {
      // Clear existing ownership links for this contact
      await ctx.supabase
        .from('properties')
        // Clearing links before re-adding them: a contact that owns
        // nothing yet clears zero rows, which is the normal path.
        // eslint-disable-next-line convoreal/supabase-write-guard
        .update({ owner_contact_id: null })
        .eq('owner_contact_id', contactId);

      const propIds = property_ids.filter(
        (id: unknown): id is string => typeof id === 'string'
      );
      if (propIds.length > 0) {
        const { data: linked, error: propErr } = await ctx.supabase
          .from('properties')
          .update({ owner_contact_id: contactId })
          .in('id', propIds)
          .select('id');
        if (propErr || linked?.length !== propIds.length) {
          console.error(
            '[PUT /api/contacts/[id]] Property link error:',
            propErr ?? `linked ${linked?.length ?? 0} of ${propIds.length}`
          );
        }
      }
    }

    // Fire-and-forget: extract AI matching preferences
    fetch(
      `${process.env.NEXT_PUBLIC_APP_URL || ''}/api/contacts/extract-preferences`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contactIds: [contactId] }),
      }
    ).catch(() => {});

    return NextResponse.json({ id: contactId });
  } catch (err) {
    return toErrorResponse(err);
  }
}

// DELETE /api/contacts/[id] — hard-delete a contact. A manager may delete
// any contact in the account; everyone else only the ones they saved,
// matching the contacts_delete RLS policy (migration 205). Dependent rows
// follow the FK rules set in migration 004: operational children cascade,
// while history (broadcast_recipients, deals) survives with a NULL
// contact_id.
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole('agent');
    const { id: contactId } = await params;

    const limit = await checkRateLimit(
      `agent:deleteContact:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    // Resolve ownership first so a refusal can name who saved the contact.
    // RLS would otherwise turn it into an indistinguishable empty result.
    const { data: existing, error: loadErr } = await ctx.supabase
      .from('contacts')
      .select('id, user_id')
      .eq('id', contactId)
      .eq('account_id', ctx.accountId)
      .maybeSingle();

    if (loadErr) {
      console.error('[DELETE /api/contacts/[id]] Load error:', loadErr);
      return NextResponse.json(
        { error: loadErr.message ?? 'Failed to delete contact' },
        { status: 500 }
      );
    }

    if (!existing) {
      return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    }

    if (ctx.orgRole !== 'org_manager' && existing.user_id !== ctx.userId) {
      const { data: owner } = await ctx.supabase
        .from('profiles')
        .select('full_name')
        .eq('user_id', existing.user_id)
        .maybeSingle();

      return NextResponse.json(
        {
          error: owner?.full_name
            ? `${owner.full_name} saved this contact, so it stays on their list. Ask them or your manager to remove it.`
            : 'A teammate saved this contact, so it stays on their list. Ask them or your manager to remove it.',
          code: 'NOT_CONTACT_OWNER',
          savedBy: owner?.full_name ?? null,
        },
        { status: 403 }
      );
    }

    // `.select()` so a row blocked by RLS or belonging to another account
    // comes back as 404 rather than a silent success on zero rows.
    const { data, error } = await ctx.supabase
      .from('contacts')
      .delete()
      .eq('id', contactId)
      .eq('account_id', ctx.accountId)
      .select('id, avatar_url')
      .maybeSingle();

    if (error) {
      console.error('[DELETE /api/contacts/[id]] Delete error:', error);
      return NextResponse.json(
        { error: error.message ?? 'Failed to delete contact' },
        { status: 500 }
      );
    }

    if (!data) {
      return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    }

    await removeContactPhotos(ctx.accountId, [data.avatar_url]);

    return NextResponse.json({ id: contactId });
  } catch (err) {
    return toErrorResponse(err);
  }
}
