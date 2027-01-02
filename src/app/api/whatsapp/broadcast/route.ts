import { NextResponse } from 'next/server';
import {
  checkListingBeforeSend,
  HIDDEN_LISTING_SEND_MESSAGE,
  isListingHidden,
  LISTING_HIDDEN_CODE,
  LISTING_SEND_REFUSALS,
} from '@/lib/moderation/listing-hold';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  truncateParametersToBudget,
  sanitizeParamText,
  type SendTimeParams,
} from '@/lib/whatsapp/template-send-builder';
import { isMessageTemplate } from '@/lib/whatsapp/template-row-guard';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import {
  CUSTOMER_WINDOW_MS,
  isReengagementError,
} from '@/lib/whatsapp/customer-window';
import { findConversation } from '@/lib/conversations/resolve';
import { listingStatusNote } from '@/lib/inventory/listing-availability';
import {
  catalogProductPendingNotice,
  isCatalogProductPending,
} from '@/lib/inventory/catalog-product-share';
import type { MessageTemplate } from '@/types';
import {
  accountPropertyShowcaseUrl,
  ensureTrackedPropertyShowcaseLink,
  trackedPropertyButtonParam,
} from '@/lib/showcase/account-showcase-url';

// Meta Cloud API rate-limit detection.
// 130429 = messaging rate limit; 131056 = pair-rate-limit. Both are retryable.
function isRateLimitError(errorMsg: string): boolean {
  return (
    errorMsg.includes('130429') ||
    errorMsg.includes('131056') ||
    errorMsg.toLowerCase().includes('rate limit') ||
    errorMsg.toLowerCase().includes('too many requests')
  );
}

interface BroadcastResult {
  phone: string;
  status: 'sent' | 'failed' | 'rate_limited' | 'catalog_pending';
  whatsapp_message_id?: string;
  error?: string;
  isRateLimited?: boolean;
  /** The availability note the agent asked to follow a template or
   *  product card for a listing that is not Available. */
  note?: 'sent' | 'window_closed' | 'failed';
}

/** A template or product card cannot carry the availability note, so
 *  it follows as free text where the recipient's 24-hour window is
 *  open; outside it the card goes alone and the result says so. */
async function sendAvailabilityNote(
  db: Awaited<ReturnType<typeof requireRole>>['supabase'],
  accountId: string,
  userId: string,
  contactId: string,
  note: string,
  send: typeof sendWhatsAppMessageAndPersist
): Promise<NonNullable<BroadcastResult['note']>> {
  const conversation = await findConversation<{ id: string }>(db, {
    accountId,
    contactId,
    columns: 'id',
  });
  if (!conversation) return 'window_closed';
  const since = new Date(Date.now() - CUSTOMER_WINDOW_MS).toISOString();
  const { data: recentReply, error } = await db
    .from('messages')
    .select('id')
    .eq('conversation_id', conversation.id)
    .eq('sender_type', 'customer')
    .gte('created_at', since)
    .limit(1)
    .maybeSingle();
  if (error) return 'failed';
  if (!recentReply) return 'window_closed';
  const res = await send({
    accountId,
    userId,
    contactId,
    conversationId: conversation.id,
    kind: 'text',
    text: note,
    senderType: 'agent',
    customDbClient: db,
  });
  if (res.success) return 'sent';
  return isReengagementError(res.error) ? 'window_closed' : 'failed';
}

/**
 * Two input shapes are accepted:
 *
 *   NEW (preferred — supports per-recipient variable substitution):
 *     {
 *       recipients: Array<{ phone: string; params: string[] }>,
 *       template_name, template_language
 *     }
 *
 *   LEGACY (all phones receive the same params — kept so existing
 *   callers don't break):
 *     {
 *       phone_numbers: string[],
 *       template_params: string[],
 *       template_name, template_language
 *     }
 *
 * Previous implementation only supported the legacy shape, and the
 * sending hook was forced to ship every batch with `templateParams[0]`
 * — meaning every recipient got contact-0's personalization. The new
 * shape is what actually fixes that.
 */
interface NewRecipient {
  phone: string;
  contact_id?: string;
  /** Body variable values, one per {{N}}. Legacy field. */
  params?: string[];
  /**
   * Structured per-send values (header text variable, media URL
   * override, URL/COPY_CODE button values). When set, takes
   * precedence over `params` for the body too — see
   * sendTemplateMessage for the merge rules.
   */
  messageParams?: SendTimeParams;
}

function resolveTemplateBodyText(bodyTemplateText: string, params: string[]) {
  return bodyTemplateText.replace(/\{\{(\d+)\}\}/g, (match, numberStr) => {
    const idx = parseInt(numberStr) - 1;
    return idx >= 0 && idx < params.length ? params[idx] : match;
  });
}

export async function POST(request: Request) {
  // Outside the main try, whose catch reports everything as a broadcast
  // failure. Running a campaign is 'agent' work and must not be
  // possible from an archived account.
  let supabase: Awaited<ReturnType<typeof requireRole>>['supabase'];
  let accountId: string;
  let userId: string;
  try {
    ({ supabase, accountId, userId } = await requireRole('agent'));
  } catch (error) {
    return toErrorResponse(error);
  }

  try {
    // Per-user broadcast budget. Note: this limits how often a user
    // can *start* a campaign, not how many messages go out inside
    // one — the fan-out loop below runs without additional gating.
    const limit = await checkRateLimit(
      `broadcast:${userId}`,
      RATE_LIMITS.broadcast
    );
    if (!limit.success) {
      return rateLimitResponse(limit);
    }

    // Only for the "sent by" name on owner-facing notifications.
    const { data: profile } = await supabase
      .from('profiles')
      .select('full_name')
      .eq('user_id', userId)
      .maybeSingle();

    const body = await request.json();
    const {
      recipients: newRecipients,
      phone_numbers,
      template_name,
      template_language,
      template_params,
      broadcast_type = 'template',
      product_catalog_id,
      product_retailer_id,
      content_text,
      property_id,
      about_property_id,
      availability_note,
    } = body;
    const listingId: string | null = property_id || about_property_id || null;

    // Normalize to a list of {phone, params, messageParams} regardless of shape.
    let recipients: NewRecipient[];
    if (Array.isArray(newRecipients) && newRecipients.length > 0) {
      recipients = newRecipients;
    } else if (Array.isArray(phone_numbers) && phone_numbers.length > 0) {
      const shared: string[] = Array.isArray(template_params)
        ? template_params
        : [];
      recipients = phone_numbers.map((phone: string) => ({
        phone,
        params: shared,
      }));
    } else {
      return NextResponse.json(
        {
          error:
            'Provide either `recipients` (preferred) or `phone_numbers` — must be a non-empty array',
        },
        { status: 400 }
      );
    }

    if (broadcast_type === 'template' && !template_name) {
      return NextResponse.json(
        { error: 'template_name is required for template broadcasts' },
        { status: 400 }
      );
    }

    if (broadcast_type === 'product' && !product_retailer_id) {
      return NextResponse.json(
        { error: 'product_retailer_id is required for product broadcasts' },
        { status: 400 }
      );
    }

    if (broadcast_type === 'product' && !property_id) {
      return NextResponse.json(
        {
          error:
            'property_id is required so product broadcasts can include a tracked Showcase URL',
        },
        { status: 400 }
      );
    }

    const { data: config, error: configError } = await supabase
      .from('whatsapp_config')
      .select('id, catalog_id')
      .eq('account_id', accountId)
      .maybeSingle();

    if (configError || !config) {
      return NextResponse.json(
        {
          error:
            'WhatsApp not configured. Please set up your WhatsApp integration first.',
        },
        { status: 400 }
      );
    }

    let propertyRow: {
      id: string;
      title: string;
      property_code: string | null;
      status: string | null;
      listing_type: string | null;
    } | null = null;
    if (property_id) {
      const { data: prop, error: propErr } = await supabase
        .from('properties')
        .select(
          'id, title, property_code, status, listing_type, moderation_hold_at'
        )
        .eq('id', property_id)
        .eq('account_id', accountId)
        .maybeSingle();
      if (propErr || !prop) {
        return NextResponse.json(
          { error: 'Property not found or access denied' },
          { status: 400 }
        );
      }
      if (isListingHidden(prop)) {
        return NextResponse.json(
          { error: HIDDEN_LISTING_SEND_MESSAGE, code: LISTING_HIDDEN_CODE },
          { status: 409 }
        );
      }
      propertyRow = prop;
    } else if (broadcast_type === 'greeting') {
      if (!property_id) {
        return NextResponse.json(
          { error: 'property_id is required for greeting broadcasts' },
          { status: 400 }
        );
      }
    }

    if (listingId && !propertyRow) {
      const check = await checkListingBeforeSend(
        supabase,
        accountId,
        listingId
      );
      if (check !== 'ok') {
        return NextResponse.json(
          {
            error: LISTING_SEND_REFUSALS[check],
            ...(check === 'hidden' ? { code: LISTING_HIDDEN_CODE } : {}),
          },
          { status: { hidden: 409, gone: 400, unread: 503 }[check] }
        );
      }
    }

    let greetingTemplateRow: MessageTemplate | null = null;
    if (broadcast_type === 'greeting') {
      const { data: rawTemplates } = await supabase
        .from('message_templates')
        .select('*')
        .eq('account_id', accountId)
        .eq('name', 'property_share')
        .limit(1);
      const rawTemplateRow =
        rawTemplates && rawTemplates.length > 0 ? rawTemplates[0] : null;
      if (rawTemplateRow && isMessageTemplate(rawTemplateRow)) {
        greetingTemplateRow = rawTemplateRow;
      }
    }

    let templateRow: MessageTemplate | null = null;
    if (broadcast_type === 'template' && template_name) {
      // Load the template row once so sendTemplateMessage can build
      // header + button components on each iteration. Loading inside
      // the loop would N+1 against Supabase for every recipient.
      let query = supabase
        .from('message_templates')
        .select('*')
        .eq('account_id', accountId)
        .eq('name', template_name);

      if (template_language) {
        query = query.eq('language', template_language);
      } else {
        query = query.eq('language', 'en_US');
      }

      const { data: rawTemplates } = await query.limit(1);
      let rawTemplateRow =
        rawTemplates && rawTemplates.length > 0 ? rawTemplates[0] : null;

      // Fallback: If not found, try to find the template in any language
      if (!rawTemplateRow) {
        const { data: fallbackTemplates } = await supabase
          .from('message_templates')
          .select('*')
          .eq('account_id', accountId)
          .eq('name', template_name)
          .limit(1);
        if (fallbackTemplates && fallbackTemplates.length > 0) {
          rawTemplateRow = fallbackTemplates[0];
        }
      }

      if (rawTemplateRow && !isMessageTemplate(rawTemplateRow)) {
        return NextResponse.json(
          {
            error:
              'Template row is malformed locally — run "Sync from Meta" in Settings to repair it before broadcasting.',
          },
          { status: 500 }
        );
      }
      templateRow = rawTemplateRow ?? null;
    }

    if (
      propertyRow &&
      broadcast_type === 'template' &&
      !templateRow?.buttons?.some(
        (button) => button.type === 'URL' && button.url.includes('{{1}}')
      )
    ) {
      return NextResponse.json(
        {
          error:
            'This property template has no dynamic Showcase URL button. Choose the approved property-share template.',
        },
        { status: 400 }
      );
    }

    const availabilityNote =
      propertyRow && availability_note === true
        ? listingStatusNote(propertyRow.status, propertyRow.listing_type)
        : null;

    const results: BroadcastResult[] = [];
    let sentCount = 0;
    let failedCount = 0;
    let catalogPending: string | null = null;
    let listingStopped = null as string | null;

    const send: typeof sendWhatsAppMessageAndPersist = async (args) => {
      if (listingId) {
        const check = await checkListingBeforeSend(
          supabase,
          accountId,
          listingId
        );
        if (check !== 'ok') {
          const error = LISTING_SEND_REFUSALS[check];
          if (check !== 'unread') listingStopped = error;
          return { success: false, error };
        }
      }
      return sendWhatsAppMessageAndPersist(args);
    };

    for (const recipient of recipients) {
      // Every later recipient would be refused the same way, so the
      // rest wait with the first rather than each costing a Meta call.
      if (catalogPending) {
        results.push({
          phone: recipient.phone,
          status: 'catalog_pending',
          error: catalogPending,
        });
        failedCount++;
        continue;
      }
      if (listingStopped) {
        results.push({
          phone: recipient.phone,
          status: 'failed',
          error: listingStopped,
        });
        failedCount++;
        continue;
      }
      let recipientContact: { id: string; name: string | null } | null = null;
      if (propertyRow) {
        const normalized = recipient.phone.replace(/\D/g, '');
        const phoneSuffix =
          normalized.length >= 8 ? normalized.slice(-8) : normalized;
        const contactQuery = supabase
          .from('contacts')
          .select('id, name')
          .eq('account_id', accountId);
        const { data } = recipient.contact_id
          ? await contactQuery.eq('id', recipient.contact_id).maybeSingle()
          : await contactQuery.like('phone', `%${phoneSuffix}`).maybeSingle();
        recipientContact = data;
        if (
          (broadcast_type === 'template' || broadcast_type === 'product') &&
          !recipientContact
        ) {
          results.push({
            phone: recipient.phone,
            status: 'failed',
            error: 'A CRM contact is required for a tracked property share',
          });
          failedCount++;
          continue;
        }
      }

      let result;
      if (broadcast_type === 'template' && template_name) {
        if (propertyRow && recipientContact && templateRow?.buttons) {
          const buttonParams = {
            ...(recipient.messageParams?.buttonParams ?? {}),
          };
          templateRow.buttons.forEach((button, index) => {
            if (button.type !== 'URL' || !button.url.includes('{{1}}')) return;
            buttonParams[index] = trackedPropertyButtonParam(
              button.url,
              propertyRow,
              recipientContact!.id
            );
          });
          recipient.messageParams = {
            ...recipient.messageParams,
            buttonParams,
          };
        }
        let bodyParams =
          recipient.messageParams?.body || recipient.params || [];
        if (templateRow?.body_text) {
          bodyParams = truncateParametersToBudget(
            templateRow.body_text,
            bodyParams
          );
        }

        // Apply truncation to header text variable if present
        if (
          templateRow &&
          templateRow.header_type === 'text' &&
          recipient.messageParams?.headerText
        ) {
          const staticHeader = (templateRow.header_content ?? '').replace(
            /\{\{(\d+)\}\}/g,
            ''
          );
          const staticHeaderLength = staticHeader.length;
          const headerBudget = Math.max(0, 60 - staticHeaderLength);
          let val = sanitizeParamText(recipient.messageParams.headerText);
          if (val.length > headerBudget) {
            if (headerBudget >= 3) {
              val = val.slice(0, headerBudget - 3) + '...';
            } else {
              val = val.slice(0, headerBudget);
            }
          }
          recipient.messageParams.headerText = val;
        }

        // Update the recipient object with the truncated parameters so they are sent to Meta
        if (recipient.messageParams) {
          recipient.messageParams.body = bodyParams;
        } else {
          recipient.params = bodyParams;
        }

        const resolvedText = templateRow?.body_text
          ? resolveTemplateBodyText(templateRow.body_text, bodyParams)
          : `[Template: ${template_name}]`;

        result = await send({
          accountId,
          userId,
          toPhone: recipient.phone,
          kind: 'template',
          senderType: 'agent', // Broadcasts logged as agent replies
          templateName: template_name,
          templateLanguage:
            templateRow?.language || template_language || 'en_US',
          templateParams: recipient.params || [],
          messageParams: recipient.messageParams || undefined,
          templateRow: templateRow ?? undefined,
          text: resolvedText,
          customDbClient: supabase,
        });
      } else if (broadcast_type === 'greeting' && propertyRow) {
        let contactName = 'there';
        if (recipientContact?.name) {
          const normalized = recipient.phone.replace(/\D/g, '');
          const cleanName = recipientContact.name.trim();
          const cleanNameDigits = cleanName.replace(/\D/g, '');
          if (cleanNameDigits !== normalized && cleanNameDigits.length < 8) {
            contactName = cleanName;
          }
        }

        const agentName = profile?.full_name || 'An agent';

        if (greetingTemplateRow) {
          const templateParams = [contactName, agentName, propertyRow.title];
          const resolvedText = resolveTemplateBodyText(
            greetingTemplateRow.body_text,
            templateParams
          );

          result = await send({
            accountId,
            userId,
            toPhone: recipient.phone,
            kind: 'template',
            senderType: 'agent',
            templateName: 'property_share',
            templateLanguage: greetingTemplateRow.language || 'en',
            templateParams,
            templateRow: greetingTemplateRow,
            text: resolvedText,
            customDbClient: supabase,
          });
        } else {
          const greetingText = `Welcome to ConvoReal! ${agentName} would like to share ${propertyRow.title} with you.`;
          result = await send({
            accountId,
            userId,
            toPhone: recipient.phone,
            kind: 'interactive',
            senderType: 'agent',
            interactiveType: 'buttons',
            interactiveBody: greetingText,
            interactiveButtons: [
              {
                id: `share_property_yes:${propertyRow.id}`,
                title: 'Sure, please send',
              },
              { id: `share_property_no:${propertyRow.id}`, title: 'No Thanks' },
            ],
            text: greetingText,
            customDbClient: supabase,
          });
        }
      } else {
        let defaultText =
          content_text || `*New Listing Available*\n\n${product_retailer_id}`;
        if (propertyRow && recipientContact) {
          const trackedUrl = await accountPropertyShowcaseUrl(
            supabase,
            accountId,
            propertyRow,
            recipientContact.id
          );
          defaultText = ensureTrackedPropertyShowcaseLink(
            defaultText,
            propertyRow,
            recipientContact.id,
            trackedUrl
          );
        }
        result = await send({
          accountId,
          userId,
          toPhone: recipient.phone,
          kind: 'product',
          senderType: 'agent',
          productCatalogId: product_catalog_id || config.catalog_id,
          productRetailerId: product_retailer_id,
          text: defaultText,
          customDbClient: supabase,
        });
      }

      if (result.success && result.whatsappMessageId) {
        const note =
          availabilityNote &&
          recipientContact &&
          (broadcast_type === 'template' || broadcast_type === 'product')
            ? await sendAvailabilityNote(
                supabase,
                accountId,
                userId,
                recipientContact.id,
                availabilityNote,
                send
              )
            : undefined;
        results.push({
          phone: recipient.phone,
          status: 'sent',
          whatsapp_message_id: result.whatsappMessageId,
          ...(note ? { note } : {}),
        });
        sentCount++;
      } else if (
        broadcast_type === 'product' &&
        isCatalogProductPending(result.error)
      ) {
        catalogPending = catalogProductPendingNotice(product_retailer_id);
        console.error(
          '[broadcast] catalog product not yet listed for WhatsApp; fan-out stopped'
        );
        if (propertyRow) {
          // Restart the indexing window both share surfaces count down,
          // so the card is not offered again until Meta has had time.
          await supabase
            .from('properties')
            // eslint-disable-next-line convoreal/supabase-write-guard
            .update({ meta_catalog_synced_at: new Date().toISOString() })
            .eq('id', propertyRow.id)
            .eq('account_id', accountId);
        }
        results.push({
          phone: recipient.phone,
          status: 'catalog_pending',
          error: catalogPending,
        });
        failedCount++;
      } else {
        const errMsg = result.error || 'Unknown error';
        const rateLimited = isRateLimitError(errMsg);
        console.error(
          `Failed to send broadcast to ${recipient.phone}:`,
          errMsg
        );
        results.push({
          phone: recipient.phone,
          status: rateLimited ? 'rate_limited' : 'failed',
          error: errMsg,
          isRateLimited: rateLimited,
        });
        failedCount++;
      }
    }

    return NextResponse.json({
      success: true,
      total: recipients.length,
      sent: sentCount,
      failed: failedCount,
      results,
    });
  } catch (error) {
    console.error('Error in WhatsApp broadcast POST:', error);
    return NextResponse.json(
      { error: 'Failed to process broadcast' },
      { status: 500 }
    );
  }
}
