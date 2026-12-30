import type { SupabaseClient } from '@supabase/supabase-js';
import {
  findLiveDelivery,
  findLiveSent,
} from '@/lib/copilot/live/broadcast-history';
import { projectNamedIn, type AudienceWarnings } from './audience-warnings';
import {
  audienceIdsOnServer,
  marketingLimitedIds,
  readPages,
  type AudienceConfig,
} from './sender';

const LATEST_BROADCASTS = 10;
const DELIVERY_CHUNK = 500;
const PROJECT_ROWS = 1000;

interface CheckContext {
  supabase: SupabaseClient;
  accountId: string;
}

async function recentlyMissedIds(ctx: CheckContext): Promise<string[]> {
  const { data, error } = await ctx.supabase
    .from('broadcasts')
    .select('id')
    .eq('account_id', ctx.accountId)
    .in('status', ['sending', 'sent', 'failed'])
    .order('created_at', { ascending: false })
    .limit(LATEST_BROADCASTS);
  if (error) throw new Error(error.message);
  const ids = ((data ?? []) as Array<{ id: string }>).map(({ id }) => id);
  if (!ids.length) return [];
  const rows = await readPages<{ contact_id: string | null }>(
    (from, to) =>
      ctx.supabase
        .from('broadcast_recipients')
        .select('contact_id')
        .in('broadcast_id', ids)
        .in('status', ['failed', 'rate_limited'])
        .is('personal_sent_at', null)
        .order('id')
        .range(from, to),
    'missed recipients'
  );
  return [...new Set(rows.flatMap(({ contact_id }) => contact_id ?? []))];
}

async function projectInMessage(
  ctx: CheckContext,
  message: string
): Promise<string | null> {
  if (!message.trim()) return null;
  const { data, error } = await ctx.supabase
    .from('properties')
    .select('project')
    .eq('account_id', ctx.accountId)
    .not('project', 'is', null)
    .order('updated_at', { ascending: false })
    .limit(PROJECT_ROWS);
  if (error) throw new Error(error.message);
  return projectNamedIn(
    message,
    ((data ?? []) as Array<{ project: string | null }>).map(
      ({ project }) => project
    )
  );
}

export async function checkBroadcastAudience(
  ctx: CheckContext,
  audience: AudienceConfig,
  { optedInOnly, message }: { optedInOnly: boolean; message: string }
): Promise<AudienceWarnings> {
  const [ids, limitedIds, missedIds, about] = await Promise.all([
    audienceIdsOnServer(ctx.supabase, ctx.accountId, audience, optedInOnly),
    marketingLimitedIds(ctx.supabase, ctx.accountId),
    recentlyMissedIds(ctx),
    projectInMessage(ctx, message),
  ]);
  const inAudience = new Set(ids);
  const limited = new Set(limitedIds.filter((id) => inAudience.has(id)));
  const candidates = missedIds.filter(
    (id) => inAudience.has(id) && !limited.has(id)
  );
  let missedLast = 0;
  for (let i = 0; i < candidates.length; i += DELIVERY_CHUNK) {
    const delivery = await findLiveDelivery(
      ctx,
      candidates.slice(i, i + DELIVERY_CHUNK)
    );
    missedLast += [...delivery.values()].filter(
      (person) => person.missedLast
    ).length;
  }
  const sent = about ? await findLiveSent(ctx, about) : null;
  const before = (sent?.people ?? []).filter(({ contactId }) =>
    inAudience.has(contactId)
  );
  return {
    limited: limited.size,
    missedLast,
    alreadySent:
      about && before.length
        ? {
            about,
            people: before.length,
            arrived: before.filter(
              ({ outcome }) => outcome !== 'failed' && outcome !== 'waiting'
            ).length,
            partial: sent?.partial ?? false,
          }
        : null,
  };
}
