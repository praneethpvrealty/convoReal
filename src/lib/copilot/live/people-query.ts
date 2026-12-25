import type { SupabaseClient } from '@supabase/supabase-js';
import {
  broadcastFollowUpMessage,
  undeliveredReason,
  type UndeliveredRow,
} from '../../broadcasts/personal-follow-up';
import type { LivePeopleQuery, LivePerson, LivePersonSource } from './people';

interface PeopleContext {
  supabase: SupabaseClient;
  accountId: string;
}

interface PersonRow {
  id: string;
  name: string | null;
  second_name: string | null;
  phone: string | null;
  classification: string | null;
  do_not_contact: boolean | null;
  said_stop: boolean | null;
  updates_off: boolean | null;
  is_dead: boolean | null;
  is_archived: boolean | null;
  turned_down: boolean | null;
  bulk_only: boolean | null;
  named_in: string[] | null;
}

const PEOPLE_LIMIT = 1000;

export async function findLivePeople(
  ctx: PeopleContext,
  query: LivePeopleQuery
): Promise<LivePerson[]> {
  if (!query.contactIds.length) return [];
  const { data, error } = await ctx.supabase.rpc('copilot_live_people', {
    p_account_id: ctx.accountId,
    p_contact_ids: query.contactIds.slice(0, PEOPLE_LIMIT),
    p_property_ids: query.propertyIds,
    p_phrases: query.phrases,
  });
  if (error) throw new Error(error.message);
  return ((data ?? []) as PersonRow[]).map((row) => ({
    id: row.id,
    name:
      [row.name, row.second_name].filter(Boolean).join(' ').trim() ||
      row.phone ||
      'Unnamed contact',
    phone: row.phone,
    role: row.classification,
    doNotContact: Boolean(row.do_not_contact),
    saidStop: Boolean(row.said_stop),
    updatesOff: Boolean(row.updates_off),
    closed: Boolean(row.is_dead) || Boolean(row.is_archived),
    turnedDown: Boolean(row.turned_down),
    bulkOnly: Boolean(row.bulk_only),
    namedIn: row.named_in ?? [],
  }));
}

/** The people a broadcast's message did not arrive for. */
export interface LiveUnreached {
  id: string;
  name: string;
  /** Null when the text was worked out per person and cannot be rebuilt. */
  message: string | null;
  total: number;
  people: Array<{ contactId: string } & LivePersonSource>;
  /** Already messaged from someone's own WhatsApp. */
  followedUp: number;
}

interface RecipientRow extends UndeliveredRow {
  contact_id: string | null;
  personal_sent_at: string | null;
}

export async function findLiveUnreached(
  ctx: PeopleContext,
  broadcastId: string,
  now: Date = new Date()
): Promise<LiveUnreached | null> {
  const { data: broadcast, error } = await ctx.supabase
    .from('broadcasts')
    .select(
      'id, name, template_name, template_language, template_variables, total_recipients'
    )
    .eq('account_id', ctx.accountId)
    .eq('id', broadcastId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!broadcast) return null;
  const [recipients, template] = await Promise.all([
    ctx.supabase
      .from('broadcast_recipients')
      .select(
        'contact_id, status, error_message, retry_after, personal_sent_at, contact:contacts(whatsapp_marketing_suppressed_until)'
      )
      .eq('broadcast_id', broadcastId)
      .in('status', ['failed', 'rate_limited'])
      .order('created_at', { ascending: true })
      .limit(PEOPLE_LIMIT),
    ctx.supabase
      .from('message_templates')
      .select('body_text')
      .eq('account_id', ctx.accountId)
      .eq('name', broadcast.template_name)
      .eq('language', broadcast.template_language)
      .limit(1)
      .maybeSingle(),
  ]);
  if (recipients.error) throw new Error(recipients.error.message);
  if (template.error) throw new Error(template.error.message);
  const rows = ((recipients.data ?? []) as RecipientRow[]).filter(
    (row): row is RecipientRow & { contact_id: string } => !!row.contact_id
  );
  const open = rows.filter((row) => !row.personal_sent_at);
  return {
    id: broadcast.id as string,
    name: (broadcast.name as string | null)?.trim() || 'Untitled broadcast',
    message: broadcastFollowUpMessage(
      {
        template_name: broadcast.template_name,
        template_variables: broadcast.template_variables,
      },
      (template.data as { body_text: string | null } | null)?.body_text ?? null
    ),
    total: Number(broadcast.total_recipients ?? 0),
    people: open.map((row) => ({
      contactId: row.contact_id,
      strength: 'strong',
      ...undeliveredReason(row, now),
    })),
    followedUp: rows.length - open.length,
  };
}
