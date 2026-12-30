import { NextResponse, after } from 'next/server';
import {
  buildPreferenceSourceText,
  extractContactPreferences,
  LISTING_TYPE_VALUES,
  preferenceSourceHash,
  type ListingType,
} from '@/lib/ai/preference-extraction';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { normalizePhoneWithCountryCode } from '@/lib/whatsapp/phone-utils';
import { assignTagsToContact } from '@/app/api/leads/email-webhook/db-utils';
import { sanitizeAreaList } from '@/lib/contacts/area-fragments';
import {
  learnedPreferencesUpdate,
  requirementAnswersUpdate,
  SAVED_BRIEF_COLUMNS,
} from '@/lib/contacts/requirement-answers';
import { enquiryStatusUpdate } from '@/lib/contacts/enquiry-review';
import { classificationAfterSubscribe } from '@/lib/flows/alerts-subscribe';
import { mergeWinnerId } from '@/lib/contacts/merge-chain';
import { resolveSellerPage } from '@/lib/showcase/seller-page';

const REQUIREMENTS_SESSION_LIMIT = { limit: 5, windowMs: 60_000 };
const REQUIREMENTS_ACCOUNT_LIMIT = { limit: 60, windowMs: 60_000 };
const MAX_NAME_LEN = 120;
const MAX_NOTES_LEN = 2000;
const MAX_LOCATIONS = 20;
const MAX_LOCATION_LEN = 120;

function resolveBudgetVal(val: number | null | undefined): number | null {
  if (val === null || val === undefined) return null;
  if (val < 100) {
    return Math.round(val * 10000000); // Crores
  } else if (val < 10000) {
    return Math.round(val * 100000); // Lakhs
  }
  return val;
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const {
      phone,
      email,
      categories, // string[]
      minBudget, // number | null
      maxBudget, // number | null
      minRoi, // number | null
      listingTypes, // string[] — 'Sale' | 'Rent', tapped in the assistant
      accountId,
      referrerContactId,
      // The assistant's number step states plainly that matching
      // listings will come to this WhatsApp number, so completing it is
      // the opt-in. Absent (the plain form), consent stays 'pending'
      // and the digest asks before sending anything.
      alertsConsent,
    } = body;
    const name =
      typeof body.name === 'string'
        ? body.name.slice(0, MAX_NAME_LEN)
        : body.name;
    const notes =
      typeof body.notes === 'string'
        ? body.notes.slice(0, MAX_NOTES_LEN)
        : body.notes;
    const locations: string[] | undefined = Array.isArray(body.locations)
      ? (body.locations as unknown[])
          .filter(
            (loc): loc is string => typeof loc === 'string' && loc.trim() !== ''
          )
          .map((loc) => loc.trim().slice(0, MAX_LOCATION_LEN))
          .slice(0, MAX_LOCATIONS)
      : undefined;

    if (!accountId) {
      return NextResponse.json(
        { error: "Missing required 'accountId' field" },
        { status: 400 }
      );
    }

    const ip =
      request.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
      request.headers.get('x-real-ip') ||
      'unknown';
    const sessionLimit = await checkRateLimit(
      `requirements:session:${ip}`,
      REQUIREMENTS_SESSION_LIMIT
    );
    if (!sessionLimit.success) return rateLimitResponse(sessionLimit);
    const accountLimit = await checkRateLimit(
      `requirements:account:${accountId}`,
      REQUIREMENTS_ACCOUNT_LIMIT
    );
    if (!accountLimit.success) return rateLimitResponse(accountLimit);

    if (!phone) {
      return NextResponse.json(
        { error: "Missing required 'phone' field" },
        { status: 400 }
      );
    }

    const normalizedPhone = normalizePhoneWithCountryCode(phone);
    if (!normalizedPhone) {
      return NextResponse.json(
        { error: 'Invalid phone number format' },
        { status: 400 }
      );
    }

    const admin = supabaseAdmin();

    // 1. Fetch account owner to use as default user_id
    const { data: account, error: accountError } = await admin
      .from('accounts')
      .select('owner_user_id')
      .eq('id', accountId)
      .maybeSingle();

    if (accountError || !account) {
      console.error(
        '[POST /api/public/requirements] Account lookup failed:',
        accountError
      );
      return NextResponse.json(
        { error: 'Invalid account ID' },
        { status: 400 }
      );
    }

    const systemUserId = account.owner_user_id;
    let targetAgentUserId = systemUserId;
    const sellerPage = body.sellerPage
      ? await resolveSellerPage(admin, body.sellerPage, accountId)
      : null;

    // Resolve target agent's user_id from the referrer contact ID
    const [linkReferrerId, sellerId] = await Promise.all(
      [referrerContactId, sellerPage?.contactId].map((id) =>
        id ? mergeWinnerId(admin, accountId, id) : null
      )
    );
    if (linkReferrerId) {
      const { data: refContact } = await admin
        .from('contacts')
        .select('email')
        .eq('id', linkReferrerId)
        .eq('account_id', accountId)
        .maybeSingle();

      if (refContact?.email) {
        const { data: agentProfile } = await admin
          .from('profiles')
          .select('user_id')
          .eq('email', refContact.email)
          .eq('account_id', accountId)
          .maybeSingle();

        if (agentProfile?.user_id) {
          targetAgentUserId = agentProfile.user_id;
        }
      }
    }

    // 2. Check if contact exists under this account
    const { data: existingContacts, error: findError } = await admin
      .from('contacts')
      .select(
        `id, name, email, classification, buyer_alerts_consent, is_merged, ${SAVED_BRIEF_COLUMNS}`
      )
      .eq('account_id', accountId)
      .eq('phone', normalizedPhone);

    if (findError) {
      console.error(
        '[POST /api/public/requirements] Contact lookup failed:',
        findError
      );
      return NextResponse.json(
        { error: 'Failed to process requirements' },
        { status: 500 }
      );
    }

    let existingContact =
      existingContacts?.find((contact) => !contact.is_merged) ?? null;
    if (!existingContact && existingContacts?.length) {
      // The number of a contact merged away: the one that was kept has it.
      const keptId = await mergeWinnerId(
        admin,
        accountId,
        existingContacts[0].id
      );
      const { data: kept } = keptId
        ? await admin
            .from('contacts')
            .select(
              `id, name, email, classification, buyer_alerts_consent, is_merged, ${SAVED_BRIEF_COLUMNS}`
            )
            .eq('id', keptId)
            .eq('account_id', accountId)
            .maybeSingle()
        : { data: null };
      if (!kept) {
        console.error(
          '[POST /api/public/requirements] Kept contact not found for a merged number'
        );
        return NextResponse.json(
          { error: 'Failed to process requirements' },
          { status: 500 }
        );
      }
      // Still merged means the kept contact was deleted: start a new one.
      existingContact = kept.is_merged ? null : kept;
    }
    let contactId: string;

    const resolvedMinBudget = resolveBudgetVal(minBudget);
    const resolvedMaxBudget = resolveBudgetVal(maxBudget);

    const statedBudget = {
      min: resolvedMinBudget || null,
      max: resolvedMaxBudget || null,
    };

    const grantsAlerts = alertsConsent === true;

    // The visitor tapped this; it does not need inferring. Kept
    // separate from contactFields so the AI pass below can fill the gap
    // when the plain form (which asks no intent question) posts none.
    const statedListingTypes = Array.isArray(listingTypes)
      ? (listingTypes as unknown[]).filter(
          (t): t is ListingType =>
            typeof t === 'string' &&
            (LISTING_TYPE_VALUES as readonly string[]).includes(t)
        )
      : [];

    const referrerId = sellerId || linkReferrerId || null;
    const contactFields = {
      name: (name || 'Website Lead').trim(),
      email: email ? email.trim().toLowerCase() : null,
      classification: 'Buyer' as const,
      min_budget: resolvedMinBudget,
      max_budget: resolvedMaxBudget,
      areas_of_interest: sanitizeAreaList(locations || []),
      property_interests: categories || [],
      min_roi: minRoi || null,
      requirements: notes || null,
      ...(statedListingTypes.length > 0
        ? { pref_listing_types: statedListingTypes }
        : {}),
      updated_at: new Date().toISOString(),
    };

    if (existingContact) {
      contactId = existingContact.id;
      // Update existing contact preferences
      const updates: Record<string, unknown> = {
        ...requirementAnswersUpdate(existingContact, {
          budget: statedBudget,
          listingTypes: statedListingTypes,
          areas: contactFields.areas_of_interest,
          categories: contactFields.property_interests,
          minRoi: contactFields.min_roi,
          notes: contactFields.requirements,
        }),
        updated_at: contactFields.updated_at,
        name: existingContact.name || contactFields.name,
        email: existingContact.email || contactFields.email,
        classification:
          classificationAfterSubscribe(existingContact.classification) ??
          existingContact.classification,
        ...enquiryStatusUpdate(false),
        ...(referrerId && referrerId !== contactId
          ? { referrer_contact_id: referrerId }
          : {}),
      };
      // Never re-grant for someone who has opted out — a new form
      // submission is not permission to resume messaging they stopped.
      if (grantsAlerts && existingContact.buyer_alerts_consent !== 'declined') {
        updates.buyer_alerts_consent = 'granted';
      }

      await admin.from('contacts').update(updates).eq('id', contactId);
    } else {
      // Create new contact
      const { data: newContact, error: createError } = await admin
        .from('contacts')
        .insert([
          {
            account_id: accountId,
            user_id: targetAgentUserId,
            phone: normalizedPhone,
            referrer: 'Website Requirements Form',
            referrer_contact_id: referrerId,
            ...enquiryStatusUpdate(true),
            ...(grantsAlerts ? { buyer_alerts_consent: 'granted' } : {}),
            ...contactFields,
          },
        ])
        .select('id')
        .single();

      if (createError) {
        console.error(
          '[POST /api/public/requirements] Contact creation failed:',
          createError
        );
        return NextResponse.json(
          { error: 'Failed to create contact' },
          { status: 500 }
        );
      }

      contactId = newContact.id;
    }

    // Auto-assign tags based on categories and budget
    const tagsToAssign: string[] = ['Website Lead'];

    // Add property type tags
    if (categories && categories.length > 0) {
      categories.forEach((cat: string) => {
        const catLower = cat.toLowerCase();
        if (
          catLower.includes('flat') ||
          catLower.includes('apartment') ||
          catLower.includes('bhk') ||
          catLower.includes('penthouse') ||
          catLower.includes('studio')
        ) {
          if (!tagsToAssign.includes('Residential'))
            tagsToAssign.push('Residential');
          if (!tagsToAssign.includes('Flat/Apartment'))
            tagsToAssign.push('Flat/Apartment');
        } else if (
          catLower.includes('plot') ||
          catLower.includes('land') ||
          catLower.includes('site') ||
          catLower.includes('agricultural')
        ) {
          if (!tagsToAssign.includes('Plots/Land'))
            tagsToAssign.push('Plots/Land');
        } else if (
          catLower.includes('house') ||
          catLower.includes('villa') ||
          catLower.includes('farm house')
        ) {
          if (!tagsToAssign.includes('Residential'))
            tagsToAssign.push('Residential');
          if (!tagsToAssign.includes('Villa')) tagsToAssign.push('Villa');
        } else if (
          catLower.includes('commercial') ||
          catLower.includes('office') ||
          catLower.includes('shop') ||
          catLower.includes('showroom')
        ) {
          if (!tagsToAssign.includes('Commercial'))
            tagsToAssign.push('Commercial');
        } else if (
          catLower.includes('industrial') ||
          catLower.includes('industry') ||
          catLower.includes('warehouse') ||
          catLower.includes('factory') ||
          catLower.includes('shed') ||
          catLower.includes('godown')
        ) {
          if (!tagsToAssign.includes('Industrial'))
            tagsToAssign.push('Industrial');
        }
      });
    }

    // Add budget-based tags
    if (resolvedMaxBudget) {
      if (resolvedMaxBudget >= 1500000000) tagsToAssign.push('Budget 150Cr+');
      else if (resolvedMaxBudget >= 1000000000)
        tagsToAssign.push('Budget 100-150Cr');
      else if (resolvedMaxBudget >= 500000000)
        tagsToAssign.push('Budget 50-100Cr');
      else if (resolvedMaxBudget >= 250000000)
        tagsToAssign.push('Budget 25-50Cr');
      else if (resolvedMaxBudget >= 100000000)
        tagsToAssign.push('Budget 10-25Cr');
      else if (resolvedMaxBudget >= 50000000)
        tagsToAssign.push('Budget 5-10Cr');
      else if (resolvedMaxBudget >= 20000000) tagsToAssign.push('Budget 2-5Cr');
      else if (resolvedMaxBudget >= 10000000) tagsToAssign.push('Budget 1-2Cr');
      else if (resolvedMaxBudget >= 5000000)
        tagsToAssign.push('Budget 50L-1Cr');
      else if (resolvedMaxBudget >= 2000000)
        tagsToAssign.push('Budget 20L-50L');
      else tagsToAssign.push('Budget <20L');
    }

    if (tagsToAssign.length > 0) {
      try {
        await assignTagsToContact(
          admin,
          accountId,
          targetAgentUserId,
          contactId,
          tagsToAssign
        );
      } catch (tagErr) {
        console.error(
          '[POST /api/public/requirements] Failed to assign tags to contact:',
          tagErr
        );
      }
    }

    // 3. Add details as a contact note
    let noteText =
      `Website Requirements Profile Submitted:\n` +
      `• Budget: ${resolvedMinBudget ? `₹${resolvedMinBudget.toLocaleString('en-IN')}` : 'Any'} to ${resolvedMaxBudget ? `₹${resolvedMaxBudget.toLocaleString('en-IN')}` : 'Any'}\n` +
      `• Categories: ${categories && categories.length > 0 ? categories.join(', ') : 'Any'}\n` +
      `• Locations: ${locations && locations.length > 0 ? locations.join(', ') : 'Any'}\n`;
    if (minRoi) {
      noteText += `• Expected Min ROI/Yield: ${minRoi}%\n`;
    }
    if (notes) {
      noteText += `• Additional Notes: ${notes.trim()}\n`;
    }

    await admin.from('contact_notes').insert([
      {
        account_id: accountId,
        contact_id: contactId,
        user_id: targetAgentUserId,
        note_text: noteText,
      },
    ]);

    // 4. Create a Todo task for the team
    await admin.from('todos').insert([
      {
        account_id: accountId,
        user_id: targetAgentUserId,
        title: `New Buyer Requirements - @${name || phone}`,
        description: `Visitor ${name || ''} (${phone}) shared their requirements. Budget: ${resolvedMinBudget ? `₹${resolvedMinBudget.toLocaleString('en-IN')}` : 'Any'}-${resolvedMaxBudget ? `₹${resolvedMaxBudget.toLocaleString('en-IN')}` : 'Any'}. Locations: ${locations ? locations.join(', ') : 'Any'}. Follow up.`,
        due_date: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        priority: 'high',
        completed: false,
        contact_id: contactId,
      },
    ]);

    // 5. Route the inquiry as an inbox message
    try {
      const { data: existingConv, error: findConvError } = await admin
        .from('conversations')
        .select('*')
        .eq('account_id', accountId)
        .eq('contact_id', contactId)
        .maybeSingle();

      let conversationId: string | undefined;
      let currentUnreadCount = 0;

      if (!findConvError && existingConv) {
        conversationId = existingConv.id;
        currentUnreadCount = existingConv.unread_count || 0;
      } else {
        const { data: newConv } = await admin
          .from('conversations')
          .insert({
            account_id: accountId,
            user_id: targetAgentUserId,
            contact_id: contactId,
            unread_count: 0,
          })
          .select()
          .single();
        conversationId = newConv?.id;
      }

      if (conversationId) {
        const inboxText =
          `📋 *Property Requirements Submitted*\n\n` +
          ResolvedRequirementsInboxText(
            name,
            normalizedPhone,
            email,
            categories,
            locations,
            resolvedMinBudget || undefined,
            resolvedMaxBudget || undefined,
            minRoi,
            notes
          );

        const { error: msgInsertError } = await admin.from('messages').insert({
          conversation_id: conversationId,
          sender_type: 'bot',
          private: true,
          content_type: 'text',
          content_text: inboxText,
          message_id: `web-requirements-${Date.now()}`,
          status: 'delivered',
          created_at: new Date().toISOString(),
        });

        if (!msgInsertError) {
          await admin
            .from('conversations')
            .update({
              last_message_text: inboxText,
              last_message_at: new Date().toISOString(),
              unread_count: currentUnreadCount + 1,
              awaiting_reply: true,
              // See /api/public/inquiry: a web form does not open Meta's
              // free-form window, so it must not stamp the anchor.
              updated_at: new Date().toISOString(),
            })
            .eq('id', conversationId);
        }
      }
    } catch (inboxErr) {
      console.error(
        '[POST /api/public/requirements] Failed to route to inbox:',
        inboxErr
      );
    }

    // 6. Learn the free text. A visitor who types "2 BHK in Purva
    // Westend" has named a project, and only AI extraction puts that
    // in pref_projects where the matching engine reads it — the
    // dropdown answers above already landed in the explicit columns.
    // Deferred with after() so the form never waits on a model call,
    // and skipped entirely when nothing was typed.
    if (typeof notes === 'string' && notes.trim()) {
      const sourceText = buildPreferenceSourceText(contactFields.requirements, [
        { note_text: noteText },
      ]);
      after(async () => {
        try {
          const prefs = await extractContactPreferences(sourceText);
          const { data: saved, error: savedErr } = existingContact
            ? await admin
                .from('contacts')
                .select(SAVED_BRIEF_COLUMNS)
                .eq('id', contactId)
                .eq('account_id', accountId)
                .single()
            : { data: null, error: null };
          if (savedErr) throw savedErr;
          const learned = saved
            ? learnedPreferencesUpdate(saved, prefs, {
                budget: statedBudget,
                areas: contactFields.areas_of_interest,
              })
            : {
                pref_property_types: prefs.property_types,
                pref_property_categories: prefs.property_categories,
                pref_bhk_min: prefs.bhk_min,
                pref_bhk_max: prefs.bhk_max,
                pref_budget_min: prefs.budget_min,
                pref_budget_max: prefs.budget_max,
                pref_areas: prefs.areas,
                pref_excluded_areas: prefs.excluded_areas,
                pref_projects: prefs.projects,
                pref_suggested_tags: prefs.suggested_tags,
                pref_min_roi: prefs.min_roi,
                pref_requires_tenanted: prefs.requires_tenanted,
                pref_facing: prefs.facing,
                pref_towers: prefs.towers,
                pref_floor_min: prefs.floor_min,
                pref_floor_max: prefs.floor_max,
                // A tapped intent outranks the model's reading of a
                // note: extraction returns [] for a plain buyer by
                // design, and writing that back would erase the answer
                // the visitor actually gave.
                pref_listing_types:
                  prefs.listing_types.length > 0
                    ? prefs.listing_types
                    : statedListingTypes.length > 0
                      ? statedListingTypes
                      : prefs.listing_types,
              };
          const { error: prefErr } = await admin
            .from('contacts')
            .update({
              ...learned,
              pref_source_hash: preferenceSourceHash(sourceText),
              pref_extracted_at: new Date().toISOString(),
            })
            .eq('id', contactId)
            .eq('account_id', accountId);
          if (prefErr) throw prefErr;

          const { generateMatchEventForContact } =
            await import('@/lib/radar/engine');
          await generateMatchEventForContact(admin, accountId, contactId);
        } catch (extractErr) {
          console.error(
            '[POST /api/public/requirements] Preference extraction failed:',
            extractErr
          );
        }
      });
    }

    return NextResponse.json({ success: true, contactId });
  } catch (err) {
    console.error('[POST /api/public/requirements] Unexpected error:', err);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

function ResolvedRequirementsInboxText(
  name: string,
  phone: string,
  email: string | undefined,
  categories: string[] | undefined,
  locations: string[] | undefined,
  minBudget: number | undefined,
  maxBudget: number | undefined,
  minRoi: number | undefined,
  notes: string | undefined
) {
  let text =
    `👤 *Name*: ${name || 'Website Lead'}\n` + `📞 *Phone*: ${phone}\n`;
  if (email) text += `📧 *Email*: ${email.trim().toLowerCase()}\n`;
  text +=
    `\n*Preferences*:\n` +
    `• Budget: ${minBudget ? `₹${minBudget.toLocaleString('en-IN')}` : 'Any'} - ${maxBudget ? `₹${maxBudget.toLocaleString('en-IN')}` : 'Any'}\n` +
    `• Categories: ${categories && categories.length > 0 ? categories.join(', ') : 'Any'}\n` +
    `• Locations: ${locations && locations.length > 0 ? locations.join(', ') : 'Any'}\n`;
  if (minRoi) {
    text += `• Min Yield ROI: ${minRoi}%\n`;
  }
  if (notes) {
    text += `💬 *Additional Notes*: ${notes.trim()}\n`;
  }
  return text;
}
