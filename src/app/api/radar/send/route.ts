import type { SupabaseClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import { truncateParametersToBudget } from '@/lib/whatsapp/template-send-builder';
import {
  PROPERTY_SHARE_TEMPLATE_NAMES,
  pickPropertyShareTemplate,
  propertyShareParams,
  shareHeaderImage,
} from '@/lib/whatsapp/property-share-template';
import {
  messageSenderLabel,
  resolveMessageSender,
} from '@/lib/whatsapp/message-sender';
import {
  resolveSendLanguage,
  isLanguageFallback,
  warnLanguageFallback,
} from '@/lib/whatsapp/template-language';
import {
  accountBrandImage,
  accountBrandName,
} from '@/lib/showcase/account-showcase-url';
import { loadEligibleRadarContacts } from '@/lib/radar/manual-contacts';
import {
  claimRadarSend,
  finishRadarSend,
  recordRadarSendProgress,
} from '@/lib/radar/send-claim';
import { RADAR_SEND_REFUSAL_MESSAGES } from '@/lib/radar/send-refusal';
import { isListingLive } from '@/lib/inventory/listing-status';
import { floorLabel } from '@/lib/inventory/floor-label';
import {
  checkListingBeforeSend,
  LISTING_SEND_REFUSALS,
} from '@/lib/moderation/listing-hold';
import { sendListingFeedbackPrompt } from '@/lib/whatsapp/listing-feedback';
import { logPropertyShare } from '@/lib/whatsapp/share-property-send';
import type { MatchEvent, MessageTemplate, Property } from '@/types';
import { formatCurrency } from '@/lib/format/currency';

// POST /api/radar/send
// Body: { eventId: string, targetIds: string[], manualContactIds?: string[],
//         resend?: boolean }
//
// One-tap send for a Match Radar event:
//   - kind 'new_property': targetIds are contact ids → each gets the
//     property (first photo + details + showcase link).
//   - kind 'buyer_updated': targetIds are property ids → the event's
//     contact gets one message per selected property.
//
// Channel selection per recipient (template-first strategy): radar
// targets almost never have an open 24-hour service window — they're
// matched buyers, not active chats — so the pre-approved
// property-details template is the default delivery path. An open
// window upgrades the send to the richer free-form message (photo +
// full details). Only when the window is closed AND the template isn't
// approved yet does a recipient come back unsent (`templateMissing`),
// and the UI offers the one-click template setup.

const SESSION_WINDOW_MS = 24 * 60 * 60 * 1000;

// Same local helper as the broadcast route / broadcasts sender — renders
// the template body with params for the persisted message text.
function resolveTemplateBodyText(bodyTemplateText: string, params: string[]) {
  return bodyTemplateText.replace(/\{\{(\d+)\}\}/g, (match, numberStr) => {
    const idx = parseInt(numberStr) - 1;
    return idx >= 0 && idx < params.length ? params[idx] : match;
  });
}

function formatPriceINR(amount: number): string {
  if (!amount || isNaN(amount)) return '';
  return formatCurrency(amount);
}

function propertyMessage(
  p: Property,
  baseUrl: string,
  visitorContactId: string
): string {
  const lines = [`🏠 *${p.title}*`];
  const price = formatPriceINR(Number(p.price));
  if (price) lines.push(`💰 *Price:* ${price}`);
  const loc = [p.sublocality, p.city].filter(Boolean).join(', ') || p.location;
  if (loc) lines.push(`📍 *Location:* ${loc}`);
  if (p.bedrooms) lines.push(`🛏️ *BHK:* ${p.bedrooms} BHK`);
  const floor = floorLabel(p);
  if (floor) lines.push(`🏢 *Floor:* ${floor}`);
  if (p.area_sqft)
    lines.push(`📐 *Area:* ${p.area_sqft} ${p.area_unit || 'Sq.Ft.'}`);
  // v= attributes Showcase Pulse engagement to this contact (never filters)
  lines.push(
    '',
    `👇 *Click the link below to view photos, location map, and full details:*`,
    `${baseUrl}/?property_id=${p.id}&v=${visitorContactId}`
  );
  return lines.join('\n');
}

/** True when the contact messaged us within the 24h service window. */
async function sessionState(
  db: SupabaseClient,
  accountId: string,
  contactId: string
): Promise<{ conversationId: string | null; open: boolean }> {
  const { data: conv } = await db
    .from('conversations')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .maybeSingle();
  if (!conv) return { conversationId: null, open: false };

  const since = new Date(Date.now() - SESSION_WINDOW_MS).toISOString();
  const { count } = await db
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conv.id)
    .eq('sender_type', 'customer')
    .gte('created_at', since);
  return { conversationId: conv.id, open: (count ?? 0) > 0 };
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRole('agent');

    const limit = await checkRateLimit(
      `radar:send:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as {
      eventId?: string;
      targetIds?: string[];
      manualContactIds?: string[];
      resend?: boolean;
    } | null;
    const eventId = body?.eventId;
    const targetIds = Array.isArray(body?.targetIds)
      ? [...new Set(body.targetIds.filter((t) => typeof t === 'string'))]
      : [];
    const manualContactIds = Array.isArray(body?.manualContactIds)
      ? [...new Set(body.manualContactIds.filter((t) => typeof t === 'string'))]
      : [];

    if (!eventId || targetIds.length === 0) {
      return NextResponse.json(
        { error: 'eventId and targetIds are required' },
        { status: 400 }
      );
    }
    if (targetIds.length > 20 || manualContactIds.length > 20) {
      return NextResponse.json(
        { error: 'A maximum of 20 contacts can be sent at once' },
        { status: 400 }
      );
    }
    const selectedIds = new Set(targetIds);
    if (manualContactIds.some((id) => !selectedIds.has(id))) {
      return NextResponse.json(
        { error: 'Every manually added contact must be selected' },
        { status: 400 }
      );
    }

    // Load event through the RLS-scoped client — proves it belongs to the
    // caller's account before any service-role work happens.
    const { data: event, error: eventErr } = await ctx.supabase
      .from('match_events')
      .select('*')
      .eq('id', eventId)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (eventErr) throw eventErr;
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    const typedEvent = event as MatchEvent;
    const computedIds = new Set(typedEvent.matches.map((match) => match.id));
    const manualIds = manualContactIds.filter((id) => !computedIds.has(id));
    if (manualIds.length > 0) {
      if (
        typedEvent.kind !== 'new_property' ||
        typedEvent.source === 'deal_mode'
      ) {
        return NextResponse.json(
          { error: 'Contacts can only be added to new listing alerts' },
          { status: 400 }
        );
      }
      const eligible = await loadEligibleRadarContacts(
        ctx.supabase,
        ctx.accountId,
        { ids: manualIds, limit: manualIds.length }
      );
      const eligibleIds = new Set(eligible.map((contact) => contact.id));
      const invalidManual = manualIds.filter((id) => !eligibleIds.has(id));
      if (invalidManual.length > 0) {
        return NextResponse.json(
          {
            error:
              'One or more added contacts are no longer eligible for alerts',
          },
          { status: 400 }
        );
      }
    }

    const allowedIds = new Set([...computedIds, ...manualIds]);
    const invalidTargets = targetIds.filter((id) => !allowedIds.has(id));
    if (invalidTargets.length > 0) {
      return NextResponse.json(
        { error: 'One or more selected targets are not part of this alert' },
        { status: 400 }
      );
    }
    const db = supabaseAdmin();
    const resend = body?.resend === true;
    const claim = await claimRadarSend(db, ctx.accountId, typedEvent, {
      resend,
    });
    if (!claim.ok) {
      return NextResponse.json(
        { error: RADAR_SEND_REFUSAL_MESSAGES[claim.code], code: claim.code },
        { status: 409 }
      );
    }
    const delivered = [...claim.deliveredIds];
    const alreadyDelivered = new Set(claim.deliveredIds);
    const targets = resend
      ? targetIds
      : targetIds.filter((id) => !alreadyDelivered.has(id));
    let claimHeld = true;
    let sentNow = 0;
    let reachedAnyone = false;
    const persistDelivered = async () => {
      claimHeld = await recordRadarSendProgress(
        db,
        ctx.accountId,
        typedEvent.id,
        claim.claimedAt,
        delivered
      );
      return claimHeld;
    };
    const reserve = async (id: string) => {
      if (alreadyDelivered.has(id)) return claimHeld;
      delivered.push(id);
      if (await persistDelivered()) return true;
      delivered.splice(delivered.indexOf(id), 1);
      return false;
    };
    const settle = async (
      id: string,
      outcome: { status: string; reachedMeta?: boolean }
    ) => {
      if (outcome.status === 'sent' || outcome.reachedMeta) {
        reachedAnyone = true;
      }
      if (outcome.status === 'sent') {
        sentNow += 1;
        return;
      }
      if (outcome.reachedMeta || alreadyDelivered.has(id)) return;
      delivered.splice(delivered.indexOf(id), 1);
      await persistDelivered();
    };

    try {
      if (targets.length === 0) {
        return NextResponse.json(
          {
            error: RADAR_SEND_REFUSAL_MESSAGES.ALREADY_SENT,
            code: 'ALREADY_SENT',
          },
          { status: 409 }
        );
      }
      const baseUrl =
        process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
      const results: Array<{
        id: string;
        status: 'sent' | 'templateMissing' | 'failed';
        channel?: 'freeform' | 'template';
        error?: string;
      }> = [];

      // Latest approved alert template (template-first channel). The
      // latest row of ANY status is also surfaced so the UI can tell
      // "not created yet" apart from "pending Meta approval".
      const { data: templateRows } = await db
        .from('message_templates')
        .select('*')
        .eq('account_id', ctx.accountId)
        .in('name', PROPERTY_SHARE_TEMPLATE_NAMES)
        .order('last_submitted_at', { ascending: false, nullsFirst: false });
      const candidates = (templateRows || []) as MessageTemplate[];
      const latestTemplate = candidates[0] ?? null;
      // One lookup for the whole batch — the brand card is per account,
      // and only the property photo varies from alert to alert.
      const [brandImage, brandName] = await Promise.all([
        accountBrandImage(db, ctx.accountId),
        accountBrandName(db, ctx.accountId),
      ]);
      const sender = await resolveMessageSender(
        db,
        ctx.accountId,
        [ctx.userId],
        brandName
      );
      /** Whether ANY of these alerts can go out at all, for the
       *  "templateMissing" report — the per-property choice happens at
       *  send time, once the header image is known. */
      const anyApproved =
        pickPropertyShareTemplate(candidates, { hasImage: true }) ??
        pickPropertyShareTemplate(candidates, { hasImage: false });

      const stoppedListings = new Map<string, string>();
      const refusalFor = async (propertyId: string): Promise<string | null> => {
        const check = await checkListingBeforeSend(
          db,
          ctx.accountId,
          propertyId
        );
        if (check === 'ok') return null;
        const reason = LISTING_SEND_REFUSALS[check];
        if (check !== 'unread') stoppedListings.set(propertyId, reason);
        return reason;
      };

      /** One alert to one contact: free-form when the window is open,
       *  template otherwise. */
      const sendAlert = async (
        contactId: string,
        contactName: string | null,
        property: Property
      ): Promise<{
        status: 'sent' | 'templateMissing' | 'failed';
        channel?: 'freeform' | 'template';
        error?: string;
        reachedMeta?: boolean;
      }> => {
        const session = await sessionState(db, ctx.accountId, contactId);

        if (session.open) {
          const firstImage = (property.images || []).find(
            (img) => img && img.trim()
          );
          let imageReachedMeta = false;
          if (firstImage) {
            const refusal = await refusalFor(property.id);
            if (refusal) return { status: 'failed', error: refusal };
            const image = await sendWhatsAppMessageAndPersist({
              accountId: ctx.accountId,
              userId: ctx.userId,
              contactId,
              kind: 'media',
              mediaKind: 'image',
              mediaLink: firstImage,
              mediaCaption: property.title,
              senderType: 'agent',
            });
            imageReachedMeta = image.success || Boolean(image.reachedMeta);
          }
          const refusal = await refusalFor(property.id);
          if (refusal) {
            return {
              status: 'failed',
              error: refusal,
              reachedMeta: imageReachedMeta,
            };
          }
          const res = await sendWhatsAppMessageAndPersist({
            accountId: ctx.accountId,
            userId: ctx.userId,
            contactId,
            kind: 'text',
            text: propertyMessage(property, baseUrl, contactId),
            senderType: 'agent',
          });
          if (!res.success) {
            return {
              status: 'failed',
              error: res.error,
              reachedMeta: imageReachedMeta || Boolean(res.reachedMeta),
            };
          }

          await logPropertyShare(
            db,
            ctx.accountId,
            ctx.userId,
            property.id,
            contactId
          );
          if (session.conversationId && !(await refusalFor(property.id))) {
            await sendListingFeedbackPrompt({
              db,
              accountId: ctx.accountId,
              userId: ctx.userId,
              contactId,
              conversationId: session.conversationId,
              matches: [{ property }],
              includeFormRow: true,
              includeExploreRows: true,
              sourcePropertyId: property.id,
            });
          }
          return { status: 'sent', channel: 'freeform' };
        }

        if (!anyApproved) return { status: 'templateMissing' };

        // The listing's own photo, or the account's brand card — a
        // Radar alert used to go out as text even for a listing with
        // photos sitting right there, because this path only ever asked
        // for the text template's names.
        const headerImage = shareHeaderImage({
          images: property.images,
          brandImage,
        });
        const language = await resolveSendLanguage(
          ctx.supabase,
          ctx.accountId,
          contactId
        );
        const alertTemplate = pickPropertyShareTemplate(candidates, {
          hasImage: Boolean(headerImage),
          language,
        });
        if (!alertTemplate) return { status: 'templateMissing' };
        if (isLanguageFallback(alertTemplate, language)) {
          warnLanguageFallback(
            'radar-send',
            ctx.accountId,
            language,
            alertTemplate
          );
        }

        // Param count follows the template's name — the signed revisions
        // carry the brokerage as {{2}}, their predecessors do not.
        const params = propertyShareParams(
          alertTemplate.name,
          contactName,
          property,
          messageSenderLabel(sender, alertTemplate.language)
        );
        const bodyParams = truncateParametersToBudget(alertTemplate.body_text, [
          ...params,
        ]);
        const buttonParams: Record<number, string> = {};
        (alertTemplate.buttons ?? []).forEach((btn, idx) => {
          if (btn.type === 'URL' && btn.url.includes('{{1}}')) {
            // v= attributes portal opens to this contact in Showcase Pulse.
            buttonParams[idx] = `?property_id=${property.id}&v=${contactId}`;
          }
        });
        const refusal = await refusalFor(property.id);
        if (refusal) return { status: 'failed', error: refusal };
        const res = await sendWhatsAppMessageAndPersist({
          accountId: ctx.accountId,
          userId: ctx.userId,
          contactId,
          kind: 'template',
          senderType: 'agent',
          templateName: alertTemplate.name,
          templateLanguage: alertTemplate.language || 'en_US',
          templateParams: bodyParams,
          messageParams: {
            body: bodyParams,
            ...(Object.keys(buttonParams).length > 0 ? { buttonParams } : {}),
            ...(headerImage ? { headerMediaUrl: headerImage } : {}),
          },
          templateRow: alertTemplate,
          text: resolveTemplateBodyText(alertTemplate.body_text, bodyParams),
        });
        if (!res.success) {
          return {
            status: 'failed',
            error: res.error,
            reachedMeta: Boolean(res.reachedMeta),
          };
        }
        await logPropertyShare(
          db,
          ctx.accountId,
          ctx.userId,
          property.id,
          contactId
        );
        return { status: 'sent', channel: 'template' };
      };

      if (typedEvent.kind === 'new_property') {
        if (!typedEvent.property_id) {
          return NextResponse.json(
            { error: 'Event has no property' },
            { status: 400 }
          );
        }
        const { data: property } = await db
          .from('properties')
          .select('*')
          .eq('id', typedEvent.property_id)
          .eq('account_id', ctx.accountId)
          .maybeSingle();
        if (!property) {
          return NextResponse.json(
            { error: 'Property no longer exists' },
            { status: 410 }
          );
        }
        const typedProperty = property as Property;
        if (!isListingLive(typedProperty)) {
          return NextResponse.json(
            {
              error: RADAR_SEND_REFUSAL_MESSAGES.LISTING_UNAVAILABLE,
              code: 'LISTING_UNAVAILABLE',
            },
            { status: 409 }
          );
        }

        // Contact names feed the template's {{1}} — one query for all targets.
        const { data: contactRows } = await db
          .from('contacts')
          .select('id, name')
          .eq('account_id', ctx.accountId)
          .in('id', targets);
        const nameById = new Map(
          (contactRows || []).map((c) => [
            c.id as string,
            c.name as string | null,
          ])
        );

        for (const contactId of targets) {
          const stopped = stoppedListings.get(typedProperty.id);
          if (stopped) {
            results.push({ id: contactId, status: 'failed', error: stopped });
            continue;
          }
          if (!claimHeld || !(await reserve(contactId))) break;
          const outcome = await sendAlert(
            contactId,
            nameById.get(contactId) ?? null,
            typedProperty
          );
          const { reachedMeta, ...result } = outcome;
          results.push({ id: contactId, ...result });
          await settle(contactId, { status: outcome.status, reachedMeta });
        }
      } else {
        // buyer_updated: send each selected property to the event's contact
        if (!typedEvent.contact_id) {
          return NextResponse.json(
            { error: 'Event has no contact' },
            { status: 400 }
          );
        }

        const [{ data: contactRow }, { data: properties }] = await Promise.all([
          db
            .from('contacts')
            .select('id, name')
            .eq('account_id', ctx.accountId)
            .eq('id', typedEvent.contact_id)
            .maybeSingle(),
          db
            .from('properties')
            .select('*')
            .eq('account_id', ctx.accountId)
            .in('id', targets),
        ]);

        // A selected listing that has left the market since the event
        // was raised is never volunteered; with none left live, the
        // send refuses as the new-listing branch does.
        const liveProperties = ((properties || []) as Property[]).filter(
          isListingLive
        );
        if (liveProperties.length === 0) {
          return NextResponse.json(
            {
              error: RADAR_SEND_REFUSAL_MESSAGES.LISTING_UNAVAILABLE,
              code: 'LISTING_UNAVAILABLE',
            },
            { status: 409 }
          );
        }

        for (const property of liveProperties) {
          if (!claimHeld || !(await reserve(property.id))) break;
          const outcome = await sendAlert(
            typedEvent.contact_id,
            (contactRow?.name as string | null) ?? null,
            property
          );
          const { reachedMeta, ...result } = outcome;
          results.push({ id: property.id, ...result });
          await settle(property.id, { status: outcome.status, reachedMeta });
        }
      }

      const stoppedReasons = new Set<string | undefined>(
        stoppedListings.values()
      );
      if (
        !reachedAnyone &&
        results.length > 0 &&
        results.every((result) => stoppedReasons.has(result.error))
      ) {
        return NextResponse.json(
          {
            error: RADAR_SEND_REFUSAL_MESSAGES.LISTING_UNAVAILABLE,
            code: 'LISTING_UNAVAILABLE',
          },
          { status: 409 }
        );
      }

      const sent = results.filter((r) => r.status === 'sent').length;
      const sentViaTemplate = results.filter(
        (r) => r.channel === 'template'
      ).length;
      const templateMissing = results.filter(
        (r) => r.status === 'templateMissing'
      ).length;
      const failed = results.filter((r) => r.status === 'failed').length;

      return NextResponse.json({
        results,
        sent,
        sentViaTemplate,
        templateMissing,
        failed,
        // Lets the UI distinguish "template not created" from "waiting on
        // Meta approval" when templateMissing > 0.
        alertTemplateStatus: latestTemplate?.status ?? null,
      });
    } finally {
      await finishRadarSend(
        db,
        ctx.accountId,
        { ...typedEvent, sent_count: claim.sentCount },
        claim.claimedAt,
        delivered,
        sentNow
      );
    }
  } catch (err) {
    console.error('[POST /api/radar/send] Unexpected error:', err);
    return toErrorResponse(err);
  }
}
