import {
  STUCK_HISTORY_LIMIT,
  STUCK_HISTORY_WINDOW_MS,
  STUCK_RESCUE_COOLDOWN_MS,
  detectStuckThread,
  rescueStuckThread,
  type StuckRescueResult,
  type ThreadMessage,
  type ThreadSender,
} from '@/lib/ai/stuck-thread';
import { questionSubjectProperties } from '@/lib/ai/lead-question';
import { carriesRequirementBrief } from '@/lib/ai/lead-routing';
import { isPropertyDisinterest } from '@/lib/whatsapp/property-disinterest';
import { isInboundVisitRequest } from '@/lib/calendar/whatsapp-scheduler';
import { withOwnLinks } from '@/lib/calendar/own-links';
import { buildPropertyContext } from '@/lib/showcase/property-qa';
import { isListingLive } from '@/lib/inventory/listing-status';
import {
  isLocationGuarded,
  localityLabel,
} from '@/lib/inventory/location-guard';
import { createNotification } from '@/lib/notifications/create';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import { AGENT_TAKEOVER_WINDOW_MS } from '@/lib/whatsapp/agent-takeover';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type { InboundChainContext, StepResult } from '../context';

const SENDERS: ThreadSender[] = ['customer', 'bot', 'agent'];

export async function stuckThreadRescue(
  ctx: InboundChainContext
): Promise<StepResult> {
  const {
    accountId,
    message,
    configOwnerUserId,
    senderPhone,
    contentText,
    ownerCheck,
    contactRecord,
    conversation,
    assignedAgentUserId,
    isControlReply,
    isPropertyOwnerSender,
  } = ctx;
  const text = (contentText || '').trim();
  if (
    message.type !== 'text' ||
    !text ||
    isControlReply ||
    ownerCheck.isOwner ||
    isPropertyOwnerSender
  ) {
    return 'continue';
  }

  const admin = supabaseAdmin();
  const { data: config } = await admin
    .from('whatsapp_config')
    .select('rescue_stuck_threads')
    .eq('account_id', accountId)
    .maybeSingle();
  if (config?.rescue_stuck_threads !== true) return 'continue';

  const now = new Date();
  const { data: rows, error: historyError } = await admin
    .from('messages')
    .select('sender_type, content_text, created_at, message_id')
    .eq('account_id', accountId)
    .eq('conversation_id', conversation.id)
    .eq('private', false)
    .is('deleted_at', null)
    .neq('status', 'failed')
    .gte(
      'created_at',
      new Date(now.getTime() - STUCK_HISTORY_WINDOW_MS).toISOString()
    )
    .order('created_at', { ascending: false })
    .limit(STUCK_HISTORY_LIMIT + 1);
  if (historyError) return 'continue';

  const history: ThreadMessage[] = (rows ?? [])
    .filter(
      (row) =>
        row.message_id !== message.id &&
        !!row.content_text?.trim() &&
        SENDERS.includes(row.sender_type as ThreadSender)
    )
    .slice(0, STUCK_HISTORY_LIMIT)
    .reverse()
    .map((row) => ({
      sender: row.sender_type as ThreadSender,
      text: row.content_text as string,
      at: row.created_at ?? now.toISOString(),
    }));

  const reasons = detectStuckThread(history, text, now);
  if (reasons.length === 0) return 'continue';
  if (isPropertyDisinterest(text)) return 'continue';
  if (
    (isInboundVisitRequest(text) || carriesRequirementBrief(text)) &&
    !reasons.includes('lead_repeated') &&
    !reasons.includes('bot_repeated')
  ) {
    return 'continue';
  }

  const openFor = (table: 'flow_runs' | 'update_sessions', status: string) =>
    admin
      .from(table)
      .select('id')
      .eq('account_id', accountId)
      .eq('contact_id', contactRecord.id)
      .eq('status', status)
      .limit(1);
  const lookups = await Promise.all([
    admin
      .from('messages')
      .select('id')
      .eq('account_id', accountId)
      .eq('conversation_id', conversation.id)
      .eq('sender_type', 'agent')
      .neq('status', 'failed')
      .gte(
        'created_at',
        new Date(now.getTime() - AGENT_TAKEOVER_WINDOW_MS).toISOString()
      )
      .limit(1),
    openFor('flow_runs', 'active'),
    openFor('update_sessions', 'collecting'),
    admin
      .from('property_draft_sessions')
      .select('id')
      .eq('account_id', accountId)
      .eq('contact_id', contactRecord.id)
      .limit(1),
  ]);
  if (lookups.some((l) => l.error || (l.data?.length ?? 0) > 0)) {
    return 'continue';
  }

  const { data: reach, error: reachError } = await admin
    .from('contacts')
    .select('is_dead, is_archived, chain_only, do_not_contact')
    .eq('account_id', accountId)
    .eq('id', contactRecord.id)
    .maybeSingle();
  if (
    reachError ||
    !reach ||
    reach.is_dead ||
    reach.is_archived ||
    reach.chain_only ||
    reach.do_not_contact
  ) {
    return 'continue';
  }

  const { data: claimed, error: claimError } = await admin
    .from('conversations')
    .update({ stuck_rescue_at: now.toISOString() })
    .eq('id', conversation.id)
    .eq('account_id', accountId)
    .or(
      `stuck_rescue_at.is.null,stuck_rescue_at.lt."${new Date(
        now.getTime() - STUCK_RESCUE_COOLDOWN_MS
      ).toISOString()}"`
    )
    .select('id');
  if (claimError || !claimed?.length) return 'continue';

  const leadName = contactRecord.name || senderPhone;
  const link = `/inbox?conversation=${conversation.id}`;
  const attempt = async (): Promise<StuckRescueResult> => {
    const [subjects, { data: appointmentRows, error: appointmentsError }] =
      await Promise.all([
        questionSubjectProperties(
          admin,
          accountId,
          contactRecord.id,
          conversation.id,
          text,
          {
            messageId: message.id,
            quotedMessageId: message.context?.id ?? null,
          }
        ),
        admin
          .from('appointments')
          .select(
            'account_id, title, event_type, start_time, property:properties(account_id, title)'
          )
          .eq('account_id', accountId)
          .or(
            `contact_id.eq.${contactRecord.id},contact_ids.cs.{${contactRecord.id}}`
          )
          .eq('status', 'scheduled')
          .gte(
            'start_time',
            new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString()
          )
          .order('start_time', { ascending: true })
          .limit(5),
      ]);

    if (appointmentsError) throw new Error(appointmentsError.message);

    const appointments = (appointmentRows ?? [])
      .map(withOwnLinks)
      .map((row) => {
        const property = (
          Array.isArray(row.property) ? row.property[0] : row.property
        ) as { title?: string | null } | null;
        const when = new Date(row.start_time).toLocaleString('en-IN', {
          timeZone: 'Asia/Kolkata',
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          hour: 'numeric',
          minute: '2-digit',
        });
        return `${row.title || row.event_type} on ${when} IST${property?.title ? ` at ${property.title}` : ''}`;
      });

    return rescueStuckThread(accountId, {
      history,
      currentText: text,
      reasons,
      propertyContexts: subjects
        .filter(isListingLive)
        .slice(0, 2)
        .map((subject) =>
          buildPropertyContext(
            isLocationGuarded(subject)
              ? { ...subject, location: localityLabel(subject) }
              : subject
          )
        ),
      appointments,
      now,
    });
  };
  const result = await attempt().catch((err: unknown): StuckRescueResult => {
    console.error('[stuck-thread] rescue could not be prepared:', err);
    return { status: 'failed' };
  });

  if (result.status !== 'ok') {
    await createNotification({
      accountId,
      userId: assignedAgentUserId,
      type: 'new_message',
      title: `Conversation stuck: ${leadName}`,
      body: text.slice(0, 140),
      entityType: 'conversation',
      entityId: conversation.id,
      link,
    });
    return 'continue';
  }

  const { verdict } = result;
  const escalate = verdict.action === 'handover' || verdict.gravity === 'high';
  const sent = await sendWhatsAppMessageAndPersist({
    accountId,
    userId: configOwnerUserId,
    contactId: contactRecord.id,
    conversationId: conversation.id,
    kind: 'text',
    senderType: 'bot',
    text: verdict.reply,
  }).catch((err: unknown) => {
    console.error('[stuck-thread] rescue reply was not sent:', err);
    return { success: false };
  });

  if (escalate || verdict.gravity === 'medium' || !sent.success) {
    await createNotification({
      accountId,
      userId: assignedAgentUserId,
      type: 'new_message',
      title:
        verdict.gravity === 'high'
          ? `Urgent: ${leadName} needs you now`
          : `Conversation stuck: ${leadName}`,
      body: (verdict.agentNote || text).slice(0, 140),
      whatsappText: `${
        verdict.gravity === 'high' ? 'Urgent' : 'Conversation stuck'
      }: ${leadName}\n${verdict.agentNote}\n\nThey wrote: "${text.slice(0, 300)}"`,
      entityType: 'conversation',
      entityId: conversation.id,
      link,
    });
  }
  if (escalate || !sent.success) {
    await admin
      .from('conversations')
      .update({ status: 'pending', updated_at: now.toISOString() })
      .eq('id', conversation.id)
      .eq('account_id', accountId)
      .select('id');
  }
  if (sent.success) return 'handled';
  return 'continue';
}
