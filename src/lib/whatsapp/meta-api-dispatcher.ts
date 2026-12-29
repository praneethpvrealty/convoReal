import { isWorkspaceArchived } from '@/lib/showcase/archived-workspace';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { standDownActiveFlowRuns } from '@/lib/whatsapp/agent-takeover';
import { storagePublicUrl } from '@/lib/storage/url';
import {
  sendTextMessage,
  sendTemplateMessage,
  sendMediaMessage,
  sendInteractiveButtons,
  sendInteractiveList,
  sendProductMessage,
  sendFlowMessage,
  MetaRequestRefusedError,
  type MediaKind,
  type InteractiveButton,
  type InteractiveListSection,
  type FlowActionPayload,
} from '@/lib/whatsapp/meta-api';
import { decrypt } from '@/lib/whatsapp/encryption';
import { resolveConversation } from '@/lib/conversations/resolve';
import {
  cleanJourneyMessage,
  buildPersonalWhatsAppJourneyMetadata,
  personalJourneyDedupeKey,
} from '@/lib/journey/personal-whatsapp-events';
import {
  sanitizePhoneForMeta,
  isValidE164,
  phoneVariants,
  isRecipientNotAllowedError,
  phonesMatch,
} from '@/lib/whatsapp/phone-utils';
import { getSandboxSystemConfig } from '@/lib/system-settings';
import { writeJourneyEvent } from '@/lib/journey/events';
import {
  CUSTOMER_WINDOW_EXPIRED_MESSAGE,
  isWithinCustomerWindow,
} from '@/lib/whatsapp/customer-window';
import {
  maybeSendNumberChangePrecursor,
  numberChangeWindow,
} from '@/lib/whatsapp/number-change-notice';
import { CHAIN_ONLY_BLOCKED_MESSAGE } from '@/lib/contacts/chain-only';
import { MAX_MERGE_HOPS } from '@/lib/contacts/merge-chain';
import { phoneMatchKey } from '@/lib/contacts/phone-key';
import { DEAD_CONTACT_BLOCKED_MESSAGE } from '@/lib/contacts/lifecycle';
import { STOP_HOLD_BLOCKED_MESSAGE } from '@/lib/contacts/stop-hold';
import { DO_NOT_CONTACT_BLOCKED_MESSAGE } from '@/lib/contacts/do-not-contact';
import {
  agentReplyBotPauseUpdate,
  BOT_PAUSED_BLOCKED_MESSAGE,
  isBotPaused,
} from '@/lib/conversations/bot-pause';
import {
  isMarketingTemplateSuppressed,
  laterSuppression,
  marketingBlockCode,
  MarketingPausedError,
  marketingRetryAfter,
  META_MARKETING_FREQUENCY_ERROR,
} from '@/lib/whatsapp/delivery-failure';
import { findDeliverableUtilityVariant } from '@/lib/whatsapp/template-language';
import {
  applyContactSalutation,
  applySalutationToTemplateParams,
  type ContactSalutation,
} from '@/lib/contacts/salutation';

/** Window within which an identical template to the same conversation is
 *  treated as a duplicate and skipped (double-submit / overlapping-trigger
 *  guard). */
const DUPLICATE_TEMPLATE_WINDOW_MS = 20_000;

/** Only substantial free-text sends are dedup-guarded, so ordinary short
 *  replies ("ok", "hi") that a user may legitimately repeat are never
 *  collapsed. The property-details blast is well over this. */
const DUPLICATE_TEXT_MIN_LENGTH = 120;

interface JourneyItemForPersonalLog {
  id: string;
  contact_id: string;
  property_id: string | null;
}

async function logPersonalWhatsAppJourneyEvents(args: {
  db: SupabaseClient;
  accountId: string;
  conversationId: string | null;
  contactId: string;
  senderType: 'user' | 'bot' | 'agent';
  senderId: string | null;
  message: string;
}) {
  if (!args.message || args.senderType !== 'agent') return;

  const { data, error } = await args.db
    .from('journey_items')
    .select('id, contact_id, property_id')
    .eq('account_id', args.accountId)
    .eq('contact_id', args.contactId);

  if (error) {
    console.error(
      '[meta-api-dispatcher] failed to load journey items:',
      error.message
    );
    return;
  }

  const items = (data ?? []) as JourneyItemForPersonalLog[];
  if (!items.length) return;

  const message = cleanJourneyMessage(args.message);
  if (!message) return;

  const normalizedSource = 'web';
  await Promise.all(
    items.map((item) =>
      writeJourneyEvent({
        db: args.db,
        accountId: args.accountId,
        itemId: item.id,
        eventType: 'outbound_whatsapp',
        createdBy: args.senderId,
        dedupeKey: personalJourneyDedupeKey({
          itemId: item.id,
          source: normalizedSource,
          senderId: args.senderId,
          message,
        }),
        metadata: buildPersonalWhatsAppJourneyMetadata({
          source: normalizedSource,
          senderType: args.senderType,
          senderId: args.senderId,
          itemId: item.id,
          contactId: args.contactId,
          propertyId: item.property_id,
          conversationId: args.conversationId,
          message,
        }),
      })
    )
  );
}

function defaultAdminClient(): SupabaseClient {
  return supabaseAdmin();
}

export interface SendWhatsAppAndPersistArgs {
  accountId: string;
  userId?: string | null;
  contactId?: string | null;
  conversationId?: string | null;
  toPhone?: string | null;
  kind: 'text' | 'template' | 'media' | 'interactive' | 'product';
  senderType: 'user' | 'bot' | 'agent';
  text?: string | null;
  templateName?: string | null;
  templateLanguage?: string | null;
  templateParams?: string[] | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  messageParams?: any | null; // For broadcast structured messageParams
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  templateRow?: any | null; // Pre-loaded template row context (useful for broadcasts)
  mediaKind?: MediaKind | null;
  mediaLink?: string | null;
  mediaCaption?: string | null;
  mediaFilename?: string | null;
  interactiveType?: 'buttons' | 'list' | 'flow' | null;
  interactiveBody?: string | null;
  interactiveButtons?: InteractiveButton[] | null;
  interactiveButtonLabel?: string | null;
  interactiveSections?: InteractiveListSection[] | null;
  // Native Meta Flow fields (interactiveType 'flow')
  flowId?: string | null;
  flowToken?: string | null;
  flowCta?: string | null;
  flowMode?: 'published' | 'draft' | null;
  flowAction?: 'navigate' | 'data_exchange' | null;
  flowActionPayload?: FlowActionPayload | null;
  headerText?: string | null;
  /** Image shown above an interactive button message's body. */
  headerImageLink?: string | null;
  footerText?: string | null;
  productCatalogId?: string | null;
  productRetailerId?: string | null;
  /** Meta's wamid of the quoted message — goes on the outgoing payload. */
  contextMessageId?: string | null;
  /** Our `messages.id` for that same quoted message. Persisted as the
   *  row's `reply_to_message_id`, which is a UUID self-FK: writing a
   *  wamid there fails the insert after Meta has already sent. */
  replyToMessageId?: string | null;
  /** Permits a send to a `chain_only` contact. Only the re-share
   *  consent chain may set this — it is the machinery that created
   *  those contacts and has to reach them. Everything else (broadcasts,
   *  automations, digests, an agent typing in the inbox) is refused, so
   *  a co-broker's downstream party is not reachable by the listing
   *  side just because the chain recorded them. */
  allowChainOnly?: boolean;
  /** Permits a send to a dead or archived contact (migration 230).
   *  Only the inbox composer sets it: an agent typing a reply to a lead
   *  who closed their enquiry is a deliberate personal message, which
   *  the product allows. Every automated sender — broadcasts,
   *  automations, digests, Radar, shares — leaves it unset and is
   *  refused. */
  allowDeadContact?: boolean;
  /** A person wrote this — the inbox composer or a reply bridged from
   *  the agent's own WhatsApp. Holds the bot back in the thread for
   *  AGENT_REPLY_BOT_PAUSE_MS. Shares, broadcasts, reminders and every
   *  other automated agent-labelled send leave it unset, so the listing
   *  Q&A after a share keeps working. */
  pausesBot?: boolean;
  /** Sends a bot-labelled message a person decided on (an approved
   *  location reveal) even while the bot is paused in the thread. The
   *  pause holds back the bot's own replies; it must not swallow a
   *  delivery the listing side has just approved. */
  bypassBotPause?: boolean;
  /** Marks a contact this call has to CREATE (toPhone with no existing
   *  match) as chain_only. For sends to someone who is a counterparty
   *  of the chain rather than a lead of this account — a location
   *  seeker who came in through a co-broker's link. An existing contact
   *  is never downgraded: a real lead who also happens to seek stays a
   *  real lead. */
  createAsChainOnly?: boolean;
  /** Set only by the number-change notice itself, so the precursor the
   *  dispatcher sends ahead of routine messages never precedes its own
   *  send. */
  numberChangeNotice?: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  customDbClient?: any;
}

export interface DispatcherResult {
  success: boolean;
  messageId?: string;
  whatsappMessageId?: string;
  error?: string;
  errorCode?: number;
  retryAfter?: string;
  reachedMeta?: boolean;
}

interface MergeableOutboundContact extends OutboundContact {
  is_merged: boolean | null;
  merged_into_id: string | null;
}

interface OutboundContact {
  id: string;
  phone: string | null;
  name: string | null;
  salutation: string | null;
  chain_only: boolean;
  is_dead: boolean;
  is_archived: boolean;
  do_not_contact?: boolean | null;
  stop_asked_at?: string | null;
  whatsapp_marketing_suppressed_until: string | null;
  whatsapp_marketing_suppression_code: number | null;
}

export const ARCHIVED_WORKSPACE_SEND_MESSAGE =
  'This workspace is archived, so it sends no messages.';

export async function sendWhatsAppMessageAndPersist(
  args: SendWhatsAppAndPersistArgs
): Promise<DispatcherResult> {
  const db = args.customDbClient || defaultAdminClient();
  const { accountId, userId, contactId, conversationId, toPhone } = args;
  let resolvedContactId = contactId;
  let resolvedContact: OutboundContact | null = null;
  let reachedMeta = false;

  // contacts.user_id and conversations.user_id are still NOT NULL — a
  // legacy holdover from the pre-account tenancy model (see migration
  // 017_account_sharing.sql). System-initiated sends (cron digests,
  // bot replies) have no acting user, so fall back to the account
  // owner rather than `null`, which violates that constraint. Lazy and
  // cached: only queried if a new row actually needs creating.
  let ownerUserId: string | undefined;
  const resolveOwnerUserId = async (): Promise<string | null> => {
    if (ownerUserId) return ownerUserId;
    const { data } = await db
      .from('accounts')
      .select('owner_user_id')
      .eq('id', accountId)
      .maybeSingle();
    ownerUserId = data?.owner_user_id || undefined;
    return ownerUserId || null;
  };

  try {
    if (await isWorkspaceArchived(db, accountId)) {
      throw new Error(ARCHIVED_WORKSPACE_SEND_MESSAGE);
    }

    let resolvedConversationId = conversationId;
    let targetPhone = toPhone;

    // 1. Resolve or Create Contact
    if (!resolvedContactId) {
      if (!targetPhone) {
        throw new Error('Either contactId or toPhone must be provided');
      }
      const normalized = targetPhone.replace(/\D/g, '');
      const phoneSuffix =
        normalized.length >= 8 ? normalized.slice(-8) : normalized;

      const { data: contacts, error } = await db
        .from('contacts')
        .select('*')
        .eq('account_id', accountId)
        .like('phone', `%${phoneSuffix}`);

      if (error) {
        console.error(
          '[meta-api-dispatcher] contact lookup error:',
          error.message
        );
      }

      const matching = (contacts ?? []).filter((c: { phone: string }) =>
        phonesMatch(c.phone, targetPhone!)
      );
      let existing = matching.find(
        (c: { is_merged?: boolean }) => !c.is_merged
      );
      if (!existing) {
        const alias = matching.find(
          (c: { is_merged?: boolean; merged_into_id?: string | null }) =>
            c.is_merged && c.merged_into_id
        ) as { merged_into_id?: string | null } | undefined;
        if (alias?.merged_into_id) {
          const { data: mergeWinner } = await db
            .from('contacts')
            .select('*')
            .eq('id', alias.merged_into_id)
            .eq('account_id', accountId)
            .eq('is_merged', false)
            .maybeSingle();
          existing = mergeWinner;
        }
      }
      if (existing) {
        resolvedContactId = existing.id;
        if (!matching.some((c: { is_merged?: boolean }) => c.is_merged)) {
          targetPhone = existing.phone;
        }
        resolvedContact = {
          ...(existing as OutboundContact),
          do_not_contact:
            !!existing.do_not_contact ||
            matching.some(
              (c: { do_not_contact?: boolean | null }) => !!c.do_not_contact
            ),
          stop_asked_at:
            existing.stop_asked_at ??
            matching.find(
              (c: { is_merged?: boolean; stop_asked_at?: string | null }) =>
                !c.is_merged && c.stop_asked_at
            )?.stop_asked_at,
        };
      } else {
        const { data: newContact, error: createError } = await db
          .from('contacts')
          .insert({
            account_id: accountId,
            user_id: userId || (await resolveOwnerUserId()),
            phone: targetPhone,
            name: targetPhone,
            chain_only: args.createAsChainOnly ?? false,
          })
          .select()
          .single();
        if (createError || !newContact) {
          throw new Error(
            `Failed to find or create contact: ${createError?.message || 'Unknown error'}`
          );
        }
        resolvedContactId = newContact.id;
        resolvedContact = newContact as OutboundContact;
      }
    } else {
      const loadContact = async (id: string) => {
        let contactErr: { message?: string } | null = null;
        let row: MergeableOutboundContact | null = null;
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const result = await db
            .from('contacts')
            .select(
              'id, phone, name, salutation, chain_only, is_dead, is_archived, do_not_contact, stop_asked_at, whatsapp_marketing_suppressed_until, whatsapp_marketing_suppression_code, is_merged, merged_into_id'
            )
            .eq('id', id)
            .eq('account_id', accountId)
            .maybeSingle();
          row = result.data as MergeableOutboundContact | null;
          contactErr = result.error;
          if (row || !contactErr) break;
        }
        if (contactErr) {
          console.error(
            '[meta-api-dispatcher] contact lookup error:',
            contactErr
          );
          throw new Error('Could not load contact. Please try again.');
        }
        return row;
      };
      let loaded = await loadContact(resolvedContactId);
      if (!loaded) {
        throw new Error('Contact not found for this account');
      }
      let winner: MergeableOutboundContact | null = loaded;
      for (
        let hop = 0;
        winner?.is_merged && winner.merged_into_id && hop < MAX_MERGE_HOPS;
        hop += 1
      ) {
        winner = await loadContact(winner.merged_into_id);
      }
      if (
        winner &&
        winner.id !== loaded.id &&
        !winner.is_merged &&
        phoneMatchKey(loaded.phone) !== null &&
        phoneMatchKey(loaded.phone) === phoneMatchKey(winner.phone)
      ) {
        const alias = loaded;
        const aliasPauseLater =
          !!alias.whatsapp_marketing_suppressed_until &&
          laterSuppression(
            winner.whatsapp_marketing_suppressed_until,
            alias.whatsapp_marketing_suppressed_until
          ) !== winner.whatsapp_marketing_suppressed_until;
        resolvedContactId = winner.id;
        resolvedConversationId = null;
        loaded = {
          ...winner,
          chain_only: winner.chain_only || alias.chain_only,
          is_dead: winner.is_dead || alias.is_dead,
          is_archived: winner.is_archived || alias.is_archived,
          do_not_contact: !!winner.do_not_contact || !!alias.do_not_contact,
          ...(aliasPauseLater
            ? {
                whatsapp_marketing_suppressed_until:
                  alias.whatsapp_marketing_suppressed_until,
                whatsapp_marketing_suppression_code:
                  alias.whatsapp_marketing_suppression_code,
              }
            : {}),
        };
      }
      resolvedContact = loaded;
      targetPhone ||= resolvedContact.phone;
    }

    if (!resolvedContact) {
      throw new Error('Contact not found for this account');
    }
    // Email-only contact (migration 253) — nothing to send to.
    if (!targetPhone) {
      throw new Error('This contact has no WhatsApp number');
    }

    // Apply the explicitly selected client honorific at the final outbound
    // boundary so broadcasts, automations, inbox sends, media captions,
    // interactive messages and templates all behave consistently.
    const contactName =
      typeof resolvedContact.name === 'string' ? resolvedContact.name : null;
    const contactSalutation =
      resolvedContact.salutation === 'Mr.' ||
      resolvedContact.salutation === 'Mrs.'
        ? (resolvedContact.salutation as ContactSalutation)
        : null;
    args.text = applyContactSalutation(
      args.text,
      contactName,
      contactSalutation
    );
    args.interactiveBody = applyContactSalutation(
      args.interactiveBody,
      contactName,
      contactSalutation
    );
    args.mediaCaption = applyContactSalutation(
      args.mediaCaption,
      contactName,
      contactSalutation
    );
    args.templateParams = applySalutationToTemplateParams(
      args.templateParams,
      contactName,
      contactSalutation
    );

    // 1b. Chain-only contacts belong to a re-share attribution chain,
    // not to this account's pipeline. Refused here rather than at each
    // caller for the same reason as the customer window below — every
    // sender funnels through this function, so this is the only place
    // that covers broadcasts, automations, digests and inbox sends
    // alike. Checked before the conversation is resolved so a blocked
    // send leaves no empty thread implying one was attempted.
    // 1c. A lead who closed their enquiry, and a contact an agent
    // archived, are both off the automated-sending list. Refused in the
    // same place and for the same reason as chain-only above: every
    // sender funnels through here, so this is the only guard that
    // covers broadcasts, automations, digests, Radar and shares at
    // once. `allowDeadContact` is the inbox composer's opt-out — an
    // agent answering a lead who called back is a deliberate personal
    // reply, not the automation this blocks.
    // 1d. Do not contact is an agent's instruction that nothing at all
    // reaches this person, so no flag a caller can pass opens it — the
    // inbox composer and every system sender are refused alike.
    if (resolvedContactId && resolvedContact.do_not_contact) {
      throw new Error(DO_NOT_CONTACT_BLOCKED_MESSAGE);
    }
    // 1e. A buyer who sent a bare STOP and has not said what they meant:
    // held for every automated sender until they write again.
    if (resolvedContact.stop_asked_at && !args.allowDeadContact) {
      throw new Error(STOP_HOLD_BLOCKED_MESSAGE);
    }
    if (resolvedContactId && !(args.allowChainOnly && args.allowDeadContact)) {
      if (!args.allowChainOnly && resolvedContact.chain_only) {
        throw new Error(CHAIN_ONLY_BLOCKED_MESSAGE);
      }
      if (
        !args.allowDeadContact &&
        (resolvedContact.is_dead || resolvedContact.is_archived)
      ) {
        throw new Error(DEAD_CONTACT_BLOCKED_MESSAGE);
      }
    }

    // Error 131049 caps Marketing per recipient; 130472 means Meta holds
    // the number in an experiment and drops Marketing to it entirely.
    // Either way, do not keep hitting the same contact while the pause
    // stands. Utility templates remain eligible and a customer reply
    // clears this value in the webhook.
    const marketingSuppressedUntil =
      resolvedContact.whatsapp_marketing_suppressed_until;
    const marketingSuppressionCode =
      resolvedContact.whatsapp_marketing_suppression_code ??
      META_MARKETING_FREQUENCY_ERROR;
    if (
      args.kind === 'template' &&
      isMarketingTemplateSuppressed(
        args.templateRow?.category,
        marketingSuppressedUntil
      )
    ) {
      // Every send path lands here, so this is the one place that can
      // route around the pause for all of them. Meta downgrades some
      // translations to Marketing while the English original stays
      // Utility, and that variant is still deliverable — take it rather
      // than refuse, when it fits the parameters already built.
      const swap = args.templateName
        ? await findDeliverableUtilityVariant(db, {
            accountId,
            name: args.templateName,
            paramCount: (args.templateParams ?? []).length,
            headerType: args.templateRow?.header_type ?? null,
          })
        : null;
      if (swap) {
        console.warn(
          `[meta-api-dispatcher] marketing paused for contact ${resolvedContactId}; sending ${swap.name} in ${swap.language} (Utility) instead`
        );
        args.templateRow = swap;
        args.templateLanguage = swap.language || args.templateLanguage;
      } else {
        throw new MarketingPausedError(
          marketingSuppressionCode,
          marketingSuppressedUntil
        );
      }
    }

    // 2. Resolve or Create Conversation
    if (!resolvedConversationId) {
      if (!resolvedContactId) {
        throw new Error(
          'Failed to find or create conversation: no contact resolved'
        );
      }
      const { conversation, error: resolveError } = await resolveConversation<{
        id: string;
      }>(db, {
        accountId,
        contactId: resolvedContactId,
        userId: userId || (await resolveOwnerUserId()),
        columns: 'id',
      });
      if (!conversation) {
        throw new Error(
          `Failed to find or create conversation: ${resolveError?.message || 'Unknown error'}`
        );
      }
      resolvedConversationId = conversation.id;
    }

    if (
      args.senderType === 'bot' &&
      !args.bypassBotPause &&
      (await isBotPaused(db, accountId, resolvedConversationId))
    ) {
      throw new Error(BOT_PAUSED_BLOCKED_MESSAGE);
    }

    // The configuration row and the 24-hour-window lookup below depend
    // on nothing the duplicate guards decide, so they leave with them
    // rather than after them: one round trip to the database instead of
    // three, which is most of what a send costs once Meta has answered.
    // Neither ever rejects: a guard below may return before they are
    // awaited, and a lookup that failed reads the same as one that found
    // nothing, which is what the checks that use them already handle.
    const configOnce = (async () => {
      let config = null;
      let configErr: { message?: string } | null = null;
      try {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const result = await db
            .from('whatsapp_config')
            .select('*')
            .eq('account_id', accountId)
            .maybeSingle();
          config = result.data;
          configErr = result.error;
          if (config) break;
        }
      } catch (err) {
        configErr = {
          message: err instanceof Error ? err.message : String(err),
        };
      }
      return { config, configErr };
    })();
    const lastInboundOnce =
      args.kind === 'text' || args.kind === 'interactive'
        ? (async () => {
            try {
              const { data } = await db
                .from('messages')
                .select('created_at')
                .eq('conversation_id', resolvedConversationId)
                .eq('sender_type', 'customer')
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();
              return (
                (data as { created_at?: string | null } | null)?.created_at ??
                null
              );
            } catch {
              return null;
            }
          })()
        : Promise.resolve(null);

    // 2b. Idempotency guard for template sends. A rapid double-submit or
    // two overlapping triggers (e.g. a manual share plus an automation, or
    // the same automation firing twice) must not deliver the identical
    // template to the same conversation twice. If the same rendered
    // template went out in the last few seconds, treat this call as
    // already-sent rather than firing a duplicate. Keyed on the rendered
    // body (`text`) so genuinely different sends (e.g. two properties) are
    // never collapsed, and blind to failed rows — a message Meta refused
    // was never delivered, so a deliberate resend of it is not a duplicate.
    if (args.kind === 'template' && args.templateName) {
      let dupQuery = db
        .from('messages')
        .select('id, message_id')
        .eq('conversation_id', resolvedConversationId)
        .eq('sender_type', args.senderType)
        .eq('content_type', 'template')
        .eq('template_name', args.templateName)
        .neq('status', 'failed')
        .gte(
          'created_at',
          new Date(Date.now() - DUPLICATE_TEMPLATE_WINDOW_MS).toISOString()
        )
        .order('created_at', { ascending: false })
        .limit(1);
      if (args.text) dupQuery = dupQuery.eq('content_text', args.text);
      const { data: recentDuplicate } = await dupQuery.maybeSingle();
      if (recentDuplicate) {
        console.warn(
          `[meta-api-dispatcher] skipped duplicate template "${args.templateName}" to conversation ${resolvedConversationId}`
        );
        return {
          success: true,
          messageId: recentDuplicate.id,
          whatsappMessageId: recentDuplicate.message_id,
        };
      }
    }

    // 2c. Same idempotency for substantial free-text sends (e.g. the
    // "complete property details" blast). Two overlapping triggers — a
    // double-tap, or approve-from-list plus approve-from-detail — must not
    // deliver the identical long message twice. Length-gated so ordinary
    // short replies are never collapsed.
    if (
      args.kind === 'text' &&
      args.text &&
      args.text.length >= DUPLICATE_TEXT_MIN_LENGTH
    ) {
      const { data: recentDuplicate } = await db
        .from('messages')
        .select('id, message_id')
        .eq('conversation_id', resolvedConversationId)
        .eq('sender_type', args.senderType)
        .eq('content_type', 'text')
        .eq('content_text', args.text)
        .neq('status', 'failed')
        .gte(
          'created_at',
          new Date(Date.now() - DUPLICATE_TEMPLATE_WINDOW_MS).toISOString()
        )
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (recentDuplicate) {
        console.warn(
          `[meta-api-dispatcher] skipped duplicate text to conversation ${resolvedConversationId}`
        );
        return {
          success: true,
          messageId: recentDuplicate.id,
          whatsappMessageId: recentDuplicate.message_id,
        };
      }
    }

    // 3. Load & Decrypt WhatsApp configuration
    const sanitized = sanitizePhoneForMeta(targetPhone);
    if (!isValidE164(sanitized)) {
      throw new Error(`Contact phone invalid format: ${targetPhone}`);
    }

    const { config, configErr } = await configOnce;
    if (configErr) {
      console.error(
        '[meta-api-dispatcher] WhatsApp configuration lookup error:',
        configErr
      );
      throw new Error(
        'Could not load WhatsApp configuration. Please try again.'
      );
    }
    if (!config) {
      throw new Error('WhatsApp not configured for this account');
    }

    let accessToken: string;
    let phoneNumberId: string;

    // Sandbox mode: use system-wide shared credentials
    if (config.integration_type === 'sandbox') {
      const sandboxSystem = await getSandboxSystemConfig();
      if (
        !sandboxSystem.enabled ||
        !sandboxSystem.access_token ||
        !sandboxSystem.phone_number_id
      ) {
        throw new Error(
          'Sandbox is not enabled or not configured by the administrator.'
        );
      }
      accessToken = decrypt(sandboxSystem.access_token);
      phoneNumberId = sandboxSystem.phone_number_id;
    } else {
      accessToken = decrypt(config.access_token);
      phoneNumberId = config.phone_number_id;
    }

    // 3b. Meta's 24-hour customer service window. Free-form text and
    // interactive cards are deliverable only within 24 hours of the
    // contact's last inbound
    // message; outside it Meta accepts the send, returns a wamid, then
    // fails it asynchronously with 131047 — the message lands in the
    // thread as a delivery failure minutes later. Every sender in the
    // codebase funnels through here, so this is the one place that can
    // stop it for automations, flows, reminders and notifications alike,
    // rather than each caller remembering to check. Callers recognise the
    // message via isReengagementError() and fall back to a template.
    // Sandbox swaps in its own system template upstream, so it is left
    // to that path.
    if (
      (args.kind === 'text' || args.kind === 'interactive') &&
      config.integration_type !== 'sandbox'
    ) {
      if (!isWithinCustomerWindow(await lastInboundOnce)) {
        throw new Error(CUSTOMER_WINDOW_EXPIRED_MESSAGE);
      }
    }

    // 3c. For seven days after the live number changed, the first
    // message to each contact is preceded by the number-change notice,
    // so a routine check-in does not arrive from a number they have
    // never seen. Claimed in a ledger before sending, so it goes once.
    if (
      !args.numberChangeNotice &&
      config.integration_type !== 'sandbox' &&
      resolvedContactId &&
      numberChangeWindow(config).active
    ) {
      // The ledger is admin-writable under RLS, and a caller's own
      // client may be an agent's; the service client writes it with
      // explicit account_id scoping, as every other guard here does.
      await maybeSendNumberChangePrecursor(
        defaultAdminClient() as unknown as SupabaseClient,
        {
          accountId,
          contactId: resolvedContactId,
          config,
          send: sendWhatsAppMessageAndPersist,
          allowDeadContact: args.allowDeadContact,
          allowChainOnly: args.allowChainOnly,
        }
      );
    }

    // 4. Send Message with Variant Retry loop
    const attemptSend = async (phone: string): Promise<string> => {
      switch (args.kind) {
        case 'template':
          if (!args.templateName) throw new Error('templateName is required');
          const resultTpl = await sendTemplateMessage({
            phoneNumberId,
            accessToken,
            to: phone,
            templateName: args.templateName,
            language: args.templateLanguage || 'en_US',
            params: args.templateParams || [],
            messageParams: args.messageParams || undefined,
            template: args.templateRow || undefined,
            contextMessageId: args.contextMessageId || undefined,
          });
          return resultTpl.messageId;

        case 'media':
          if (!args.mediaKind || !args.mediaLink) {
            throw new Error('mediaKind and mediaLink are required');
          }
          const resultMed = await sendMediaMessage({
            phoneNumberId,
            accessToken,
            to: phone,
            kind: args.mediaKind,
            link: storagePublicUrl(args.mediaLink),
            caption: args.mediaCaption || undefined,
            filename: args.mediaFilename || undefined,
            // Every other branch forwards this; media dropped it, so a
            // photo sent as a reply arrived in WhatsApp unquoted.
            contextMessageId: args.contextMessageId || undefined,
          });
          return resultMed.messageId;

        case 'interactive':
          if (!args.interactiveBody)
            throw new Error('interactiveBody is required');
          if (args.interactiveType === 'flow') {
            if (!args.flowId || !args.flowToken || !args.flowCta) {
              throw new Error('flowId, flowToken and flowCta are required');
            }
            const resultFlow = await sendFlowMessage({
              phoneNumberId,
              accessToken,
              to: phone,
              bodyText: args.interactiveBody,
              headerText: args.headerText || undefined,
              footerText: args.footerText || undefined,
              flowId: args.flowId,
              flowToken: args.flowToken,
              flowCta: args.flowCta,
              mode: args.flowMode || undefined,
              flowAction: args.flowAction || undefined,
              flowActionPayload: args.flowActionPayload || undefined,
              contextMessageId: args.contextMessageId || undefined,
            });
            return resultFlow.messageId;
          } else if (args.interactiveType === 'buttons') {
            if (!args.interactiveButtons)
              throw new Error('interactiveButtons are required');
            const resultBtn = await sendInteractiveButtons({
              phoneNumberId,
              accessToken,
              to: phone,
              bodyText: args.interactiveBody,
              buttons: args.interactiveButtons,
              headerText: args.headerText || undefined,
              headerImageLink: args.headerImageLink
                ? storagePublicUrl(args.headerImageLink)
                : undefined,
              footerText: args.footerText || undefined,
            });
            return resultBtn.messageId;
          } else {
            if (!args.interactiveButtonLabel || !args.interactiveSections) {
              throw new Error(
                'interactiveButtonLabel and interactiveSections are required'
              );
            }
            const resultList = await sendInteractiveList({
              phoneNumberId,
              accessToken,
              to: phone,
              bodyText: args.interactiveBody,
              buttonLabel: args.interactiveButtonLabel,
              sections: args.interactiveSections,
              headerText: args.headerText || undefined,
              footerText: args.footerText || undefined,
            });
            return resultList.messageId;
          }

        case 'product':
          if (!args.productCatalogId || !args.productRetailerId) {
            throw new Error(
              'productCatalogId and productRetailerId are required'
            );
          }
          const resultProd = await sendProductMessage({
            phoneNumberId,
            accessToken,
            to: phone,
            catalogId: args.productCatalogId,
            productRetailerId: args.productRetailerId,
            bodyText: args.text || undefined,
            footerText: args.footerText || undefined,
            contextMessageId: args.contextMessageId || undefined,
          });
          return resultProd.messageId;

        case 'text':
        default:
          if (!args.text) throw new Error('text content is required');
          const resultTxt = await sendTextMessage({
            phoneNumberId,
            accessToken,
            to: phone,
            text: args.text,
            contextMessageId: args.contextMessageId || undefined,
          });
          return resultTxt.messageId;
      }
    };

    const variants = phoneVariants(sanitized);
    let workingPhone = sanitized;
    let waMessageId = '';
    let lastError: unknown = null;

    for (const v of variants) {
      try {
        waMessageId = await attemptSend(v);
        workingPhone = v;
        lastError = null;
        break;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!isRecipientNotAllowedError(msg)) {
          reachedMeta = !(err instanceof MetaRequestRefusedError);
          throw err;
        }
        lastError = err;
      }
    }

    if (lastError) throw lastError;
    reachedMeta = true;

    // 5. Success Post-Processing
    // Update contact phone if working variant is different
    if (workingPhone !== sanitized) {
      await db
        .from('contacts')
        .update({ phone: workingPhone })
        .eq('id', resolvedContactId);
    }

    // Determine message attributes
    const content_type =
      args.kind === 'template'
        ? 'template'
        : args.kind === 'media'
          ? args.mediaKind || 'document'
          : args.kind === 'interactive' || args.kind === 'product'
            ? 'interactive'
            : 'text';

    const content_text =
      args.kind === 'text'
        ? args.text
        : args.kind === 'media'
          ? args.mediaCaption || null
          : args.kind === 'interactive'
            ? args.interactiveBody || null
            : args.kind === 'product'
              ? args.text || '[Product Listing]'
              : args.text || null; // Fallback to provided text

    const template_name = args.kind === 'template' ? args.templateName : null;

    // Insert message record
    const { data: insertedMsg, error: insertErr } = await db
      .from('messages')
      .insert({
        conversation_id: resolvedConversationId,
        sender_type: args.senderType,
        content_type,
        content_text,
        media_url:
          args.kind === 'media' && args.mediaLink
            ? storagePublicUrl(args.mediaLink)
            : args.kind === 'interactive' && args.headerImageLink
              ? storagePublicUrl(args.headerImageLink)
              : null,
        template_name,
        message_id: waMessageId,
        status: 'sent',
        reply_to_message_id: args.replyToMessageId || null,
      })
      .select()
      .single();

    if (insertErr) {
      throw new Error(
        `Sent to Meta but DB insert failed: ${insertErr.message}`
      );
    }

    // Update conversation preview text
    const previewText =
      args.kind === 'template'
        ? content_text || `[template:${args.templateName}]`
        : args.kind === 'media'
          ? args.mediaCaption?.trim() || `[${args.mediaKind}]`
          : args.kind === 'interactive'
            ? args.interactiveBody || '[interactive]'
            : args.kind === 'product'
              ? args.text || '[Product Listing]'
              : args.text || '';

    if (!resolvedConversationId || !resolvedContactId) {
      throw new Error('Failed to resolve conversation or contact after send');
    }

    void logPersonalWhatsAppJourneyEvents({
      db,
      accountId,
      conversationId: resolvedConversationId,
      contactId: resolvedContactId,
      senderType: args.senderType,
      senderId: userId ?? null,
      message: previewText,
    }).catch((err) => {
      console.error(
        '[meta-api-dispatcher] failed to persist personal WhatsApp journey event:',
        err instanceof Error ? err.message : 'Unknown error'
      );
    });

    // The thread bookkeeping after a send touches three independent
    // rows, so it goes out as one wave rather than three round trips.
    const conversationTouch = db
      .from('conversations')
      .update({
        last_message_text: previewText,
        last_message_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        awaiting_reply: false,
        ...(args.senderType === 'agent' && args.pausesBot
          ? agentReplyBotPauseUpdate()
          : {}),
      })
      .eq('id', resolvedConversationId);

    // A human replied — the chatbot's "Talk to an Agent" handoff flag
    // is resolved, so the thread leaves the pending queue.
    const handoffResolved =
      args.senderType === 'agent'
        ? db
            .from('conversations')
            .update({
              status: 'open',
              close_reason: null,
              close_note: null,
              closed_at: null,
            })
            .eq('id', resolvedConversationId)
            .eq('status', 'pending')
        : Promise.resolve(null);

    // Flow integration: Pause active Flow runs if agent manually sends a message.
    //
    // ALWAYS through the admin client, never `db`. A send from the
    // inbox passes its RLS-scoped client in, and flow_runs carries only
    // a SELECT policy — so this update was refused, returned zero rows
    // and no error, and the pause silently did nothing for every human
    // reply. A lead negotiating with an agent kept being answered
    // "Sorry, I didn't quite catch that" by a run nobody could stop.
    // .select() makes a future refusal visible instead of silent.
    //
    // Never let the pause fail the send it follows — the message has
    // already reached the lead by this point.
    const flowsStoodDown = (async () => {
      if (args.senderType !== 'agent' || !resolvedContactId) return;
      try {
        const paused = await standDownActiveFlowRuns(
          defaultAdminClient() as unknown as SupabaseClient,
          accountId,
          resolvedContactId
        );
        if (paused > 0) {
          console.log(
            `[meta-api-dispatcher] paused ${paused} flow run(s) — agent replied`
          );
        }
      } catch (flowErr) {
        console.error('[meta-api-dispatcher] flow pause warning:', flowErr);
      }
    })();

    await Promise.all([conversationTouch, handoffResolved, flowsStoodDown]);

    // What the agent just told the buyer may be a fact about the
    // listing ("seller's final price is 10.5k per sqft"). Propose it
    // back onto the property so the next buyer's question is answered
    // from the record instead of retyped.
    //
    // Admin client for the same reason the flow pause above uses one: a
    // send from the inbox passes its RLS-scoped client in, and the
    // suggestion is written on behalf of the account, not the caller.
    // Awaited so a serverless invocation is not torn down mid-write;
    // learnFromAgentReply gates on a free regex first, so the ordinary
    // reply costs one predicate and returns.
    if (
      args.senderType === 'agent' &&
      args.kind === 'text' &&
      args.text &&
      resolvedContactId
    ) {
      try {
        const { learnFromAgentReply } = await import('@/lib/ai/chat-learning');
        await learnFromAgentReply({
          db: defaultAdminClient() as unknown as SupabaseClient,
          accountId,
          contactId: resolvedContactId,
          conversationId: resolvedConversationId ?? null,
          messageId: insertedMsg.id,
          text: args.text,
        });
      } catch (learnErr) {
        console.error('[meta-api-dispatcher] chat learning warning:', learnErr);
      }
    }

    return {
      success: true,
      messageId: insertedMsg.id,
      whatsappMessageId: waMessageId,
    };
  } catch (error) {
    const errorMsg =
      error instanceof Error ? error.message : 'Unknown Meta API error';
    console.error('[meta-api-dispatcher] delivery failure:', errorMsg);
    const blockCode = marketingBlockCode(error);
    if (blockCode !== null) {
      const activeSuppression =
        resolvedContact?.whatsapp_marketing_suppressed_until;
      // Our own guard refusing a send is not a new Meta verdict. Writing
      // a fresh horizon here would push the pause out on every attempt,
      // so a recurring automation could keep it alive forever.
      if (error instanceof MarketingPausedError) {
        return {
          success: false,
          error: errorMsg,
          errorCode: blockCode,
          ...(error.pausedUntil ? { retryAfter: error.pausedUntil } : {}),
        };
      }
      // An experiment block outlasts a frequency cooldown, so the later
      // of the two wins rather than the newer one shortening the pause.
      const retryAfter = laterSuppression(
        activeSuppression,
        marketingRetryAfter(new Date(), blockCode)
      );
      if (resolvedContactId && retryAfter !== activeSuppression) {
        const { error: suppressionError } = await db
          .from('contacts')
          .update({
            whatsapp_marketing_suppressed_until: retryAfter,
            whatsapp_marketing_suppression_code: blockCode,
            updated_at: new Date().toISOString(),
          })
          .eq('id', resolvedContactId)
          .eq('account_id', accountId);
        if (suppressionError) {
          console.error(
            '[meta-api-dispatcher] failed to persist marketing suppression:',
            suppressionError
          );
        }
      }
      return {
        success: false,
        error: errorMsg,
        errorCode: blockCode,
        retryAfter,
      };
    }
    return {
      success: false,
      error: errorMsg,
      ...(reachedMeta ? { reachedMeta: true } : {}),
    };
  }
}
