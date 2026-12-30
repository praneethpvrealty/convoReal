import type { SupabaseClient } from '@supabase/supabase-js';
import {
  marketingLimitReason,
  marketingPauseWarning,
} from '../../broadcasts/personal-follow-up';
import { singleLineMessage } from '../../broadcasts/carrier-template';
import { liveSearchTerms } from './records';

interface HistoryContext {
  supabase: SupabaseClient;
  accountId: string;
}

/** What past broadcasts say about messaging someone again. */
export interface LiveDelivery {
  /** Set while Meta is holding marketing messages back from them. */
  limit?: { reason: string; warning: string };
  /** The newest broadcast that included them did not arrive. */
  missedLast?: boolean;
}

export interface LiveSentPerson {
  contactId: string;
  name: string;
  role: string | null;
  outcome: 'arrived' | 'sent' | 'failed' | 'waiting' | 'personal';
  broadcast: string;
  at: string;
}

/** Who past broadcasts mentioning some words went to. */
export interface LiveSent {
  broadcasts: Array<{ id: string; name: string; at: string }>;
  people: LiveSentPerson[];
  /** More broadcasts or people matched than were read. */
  partial: boolean;
}

const CONTACT_CHUNK = 100;
const LATEST_BROADCASTS = 10;
const SEARCHED_BROADCASTS = 200;
const READ_ROWS = 1000;

function chunks(ids: string[]): string[][] {
  return Array.from({ length: Math.ceil(ids.length / CONTACT_CHUNK) }, (_, i) =>
    ids.slice(i * CONTACT_CHUNK, (i + 1) * CONTACT_CHUNK)
  );
}

export async function findLiveDelivery(
  ctx: HistoryContext,
  contactIds: string[],
  now: Date = new Date()
): Promise<Map<string, LiveDelivery>> {
  const found = new Map<string, LiveDelivery>();
  if (!contactIds.length) return found;
  const latest = await ctx.supabase
    .from('broadcasts')
    .select('id')
    .eq('account_id', ctx.accountId)
    .in('status', ['sending', 'sent', 'failed'])
    .order('created_at', { ascending: false })
    .limit(LATEST_BROADCASTS);
  if (latest.error) throw new Error(latest.error.message);
  const order = ((latest.data ?? []) as Array<{ id: string }>).map(
    ({ id }) => id
  );
  await Promise.all(
    chunks([...new Set(contactIds)]).map(async (ids) => {
      const [paused, received] = await Promise.all([
        ctx.supabase
          .from('contacts')
          .select('id, whatsapp_marketing_suppressed_until')
          .eq('account_id', ctx.accountId)
          .in('id', ids)
          .gt('whatsapp_marketing_suppressed_until', now.toISOString()),
        order.length
          ? ctx.supabase
              .from('broadcast_recipients')
              .select('broadcast_id, contact_id, status, personal_sent_at')
              .in('broadcast_id', order)
              .in('contact_id', ids)
              .neq('status', 'pending')
              .limit(READ_ROWS)
          : { data: [], error: null },
      ]);
      if (paused.error) throw new Error(paused.error.message);
      if (received.error) throw new Error(received.error.message);
      const newest = new Map<string, { at: number; missed: boolean }>();
      for (const row of (received.data ?? []) as Array<{
        broadcast_id: string;
        contact_id: string;
        status: string;
        personal_sent_at: string | null;
      }>) {
        const at = order.indexOf(row.broadcast_id);
        const seen = newest.get(row.contact_id);
        if (seen && seen.at <= at) continue;
        newest.set(row.contact_id, {
          at,
          missed:
            !row.personal_sent_at &&
            ['failed', 'rate_limited'].includes(row.status),
        });
      }
      for (const [id, { missed }] of newest) {
        if (missed) found.set(id, { missedLast: true });
      }
      for (const row of (paused.data ?? []) as Array<{
        id: string;
        whatsapp_marketing_suppressed_until: string | null;
      }>) {
        const until = row.whatsapp_marketing_suppressed_until;
        const warning = marketingPauseWarning(until, now);
        if (!until || !warning) continue;
        found.set(row.id, {
          ...found.get(row.id),
          limit: { reason: marketingLimitReason(new Date(until)), warning },
        });
      }
    })
  );
  return found;
}

function outcomeOf(
  status: string,
  personal: string | null
): LiveSentPerson['outcome'] {
  if (personal) return 'personal';
  if (['delivered', 'read', 'replied'].includes(status)) return 'arrived';
  if (['failed', 'rate_limited'].includes(status)) return 'failed';
  return status === 'sent' ? 'sent' : 'waiting';
}

const OUTCOME_RANK: Record<LiveSentPerson['outcome'], number> = {
  arrived: 4,
  personal: 3,
  sent: 2,
  waiting: 1,
  failed: 0,
};

function writtenIn(row: {
  name: string | null;
  template_variables: unknown;
}): string {
  const values = Object.values(
    (row.template_variables as Record<string, { value?: unknown }> | null) ?? {}
  );
  return singleLineMessage(
    [row.name, ...values.map((entry) => entry?.value)]
      .filter((value): value is string => typeof value === 'string')
      .join(' ')
  ).toLowerCase();
}

/** Everyone sent a broadcast whose name or message holds all these words. */
export async function findLiveSent(
  ctx: HistoryContext,
  words: string
): Promise<LiveSent> {
  const terms = liveSearchTerms(words);
  if (!terms.length) return { broadcasts: [], people: [], partial: false };
  const { data, error } = await ctx.supabase
    .from('broadcasts')
    .select('id, name, template_variables, created_at')
    .eq('account_id', ctx.accountId)
    .in('status', ['sending', 'sent', 'failed'])
    .order('created_at', { ascending: false })
    .limit(SEARCHED_BROADCASTS);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Array<{
    id: string;
    name: string | null;
    template_variables: unknown;
    created_at: string;
  }>;
  const matching = rows.filter((row) => {
    const written = writtenIn(row);
    return terms.every((term) => written.includes(term));
  });
  const broadcasts = matching.slice(0, LATEST_BROADCASTS).map((row) => ({
    id: row.id,
    name: row.name?.trim() || 'Untitled broadcast',
    at: row.created_at,
  }));
  if (!broadcasts.length) {
    return {
      broadcasts,
      people: [],
      partial: rows.length === SEARCHED_BROADCASTS,
    };
  }
  const recipients = await ctx.supabase
    .from('broadcast_recipients')
    .select(
      'broadcast_id, contact_id, status, personal_sent_at, contact:contacts(name, second_name, classification)'
    )
    .in(
      'broadcast_id',
      broadcasts.map(({ id }) => id)
    )
    .order('created_at', { ascending: false })
    .limit(READ_ROWS);
  if (recipients.error) throw new Error(recipients.error.message);
  const people = new Map<string, LiveSentPerson>();
  const read = (recipients.data ?? []) as unknown as Array<{
    broadcast_id: string;
    contact_id: string | null;
    status: string;
    personal_sent_at: string | null;
    contact:
      | {
          name: string | null;
          second_name: string | null;
          classification: string | null;
        }
      | Array<{
          name: string | null;
          second_name: string | null;
          classification: string | null;
        }>
      | null;
  }>;
  for (const row of read) {
    const broadcast = broadcasts.find(({ id }) => id === row.broadcast_id);
    if (!row.contact_id || !broadcast) continue;
    const contact = Array.isArray(row.contact) ? row.contact[0] : row.contact;
    const outcome = outcomeOf(row.status, row.personal_sent_at);
    const seen = people.get(row.contact_id);
    if (seen && OUTCOME_RANK[seen.outcome] >= OUTCOME_RANK[outcome]) continue;
    people.set(row.contact_id, {
      contactId: row.contact_id,
      name:
        [contact?.name, contact?.second_name]
          .filter(Boolean)
          .join(' ')
          .trim() || 'Unnamed contact',
      role: contact?.classification ?? null,
      outcome,
      broadcast: broadcast.name,
      at: broadcast.at,
    });
  }
  return {
    broadcasts,
    people: [...people.values()],
    partial:
      matching.length > broadcasts.length ||
      rows.length === SEARCHED_BROADCASTS ||
      read.length === READ_ROWS,
  };
}
