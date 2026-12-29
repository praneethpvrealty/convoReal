import type { SupabaseClient } from '@supabase/supabase-js';
import { subDays } from 'date-fns';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { liveLeftOutReason } from './people';
import { findLivePeople, findLiveUnreached } from './people-query';
import type { LiveResult, LiveResultItem } from './protocol';
import { findLiveRecords, LIVE_ID_LIMIT, type LiveRecord } from './records';
import { LIVE_RESULT_HISTORY, type LiveResultEntry } from './results';
import { editLiveRows } from './ticks';

/** The privacy page states this period. */
export const LIVE_RESULT_DAYS = 30;
export const LIVE_ALREADY_REACHED = 'Already reached since';

interface SavedContext {
  supabase: SupabaseClient;
  accountId: string;
  userId: string;
}

/** A row about a record is stored without the record's own words. */
type SavedItem = Omit<LiveResultItem, 'label'> & {
  label?: string;
  /** The subtitle was the record's facts, not a reason the Helper gave. */
  facts?: true;
};

const recordKey = (ref: { entity: string; id: string }) =>
  `${ref.entity}:${ref.id}`;

async function loadRecords(
  ctx: SavedContext,
  results: LiveResult[]
): Promise<Map<string, LiveRecord>> {
  const wanted = new Map<string, Set<string>>();
  for (const { groups } of results) {
    for (const { ref } of groups.flatMap(({ items }) => items)) {
      if (!ref) continue;
      wanted.set(ref.entity, (wanted.get(ref.entity) ?? new Set()).add(ref.id));
    }
  }
  const found = new Map<string, LiveRecord>();
  await Promise.all(
    [...wanted].flatMap(([entity, set]) => {
      const ids = [...set];
      return Array.from(
        { length: Math.ceil(ids.length / LIVE_ID_LIMIT) },
        async (_, page) => {
          const read = await findLiveRecords(ctx, {
            entity,
            ids: ids.slice(page * LIVE_ID_LIMIT, (page + 1) * LIVE_ID_LIMIT),
          });
          if ('error' in read) return;
          for (const record of read.records) {
            found.set(recordKey({ entity, id: record.id }), record);
          }
        }
      );
    })
  );
  return found;
}

export async function saveLiveResult(
  ctx: SavedContext,
  entry: Required<LiveResultEntry>
): Promise<void> {
  const records = await loadRecords(ctx, [entry.result]);
  const result = {
    ...entry.result,
    groups: entry.result.groups.map((group) => ({
      ...group,
      items: group.items.map((item): SavedItem => {
        if (!item.ref) return item;
        const facts = records.get(recordKey(item.ref))?.subtitle ?? '';
        return (item.subtitle ?? '') === facts
          ? { ...item, label: undefined, subtitle: undefined, facts: true }
          : { ...item, label: undefined };
      }),
    })),
  };
  const admin = supabaseAdmin();
  const { error } = await admin.from('copilot_live_results').insert({
    id: entry.id,
    account_id: ctx.accountId,
    user_id: ctx.userId,
    task: entry.task,
    result,
    created_at: entry.at,
  });
  if (error) throw new Error(error.message);

  const { data: older, error: olderError } = await admin
    .from('copilot_live_results')
    .select('id')
    .eq('account_id', ctx.accountId)
    .eq('user_id', ctx.userId)
    .order('created_at', { ascending: false })
    .range(LIVE_RESULT_HISTORY, LIVE_RESULT_HISTORY + 49);
  if (olderError) throw new Error(olderError.message);
  if (!older?.length) return;
  const { error: deleteError } = await admin
    .from('copilot_live_results')
    .delete()
    .eq('account_id', ctx.accountId)
    .eq('user_id', ctx.userId)
    .in(
      'id',
      older.map(({ id }) => id as string)
    );
  if (deleteError) throw new Error(deleteError.message);
}

/** Fills the rows in from today's records. A deleted record loses its row. */
function withRecords(
  result: LiveResult,
  records: Map<string, LiveRecord>
): LiveResult {
  return {
    ...result,
    groups: result.groups.map((group) => {
      const items = (group.items as SavedItem[]).flatMap(
        ({ facts, label, ...item }): LiveResultItem[] => {
          if (!item.ref) return [{ ...item, label: label ?? '' }];
          const record = records.get(recordKey(item.ref));
          if (!record) return [];
          return [
            {
              ...item,
              label: record.title,
              ...(facts && record.subtitle
                ? { subtitle: record.subtitle }
                : {}),
            },
          ];
        }
      );
      return {
        ...group,
        items,
        ...(group.total == null
          ? {}
          : { total: group.total - (group.items.length - items.length) }),
      };
    }),
  };
}

/** Takes out of the running anyone who must not be messaged any more. */
async function withPeopleChecked(
  ctx: SavedContext,
  result: LiveResult
): Promise<LiveResult> {
  if (!result.broadcast && !result.followUp) return result;
  const contactIds = result.groups.flatMap(({ items }) =>
    items.flatMap(({ tick, ref }) => (tick != null && ref ? [ref.id] : []))
  );
  const [people, missed] = await Promise.all([
    findLivePeople(ctx, { contactIds, propertyIds: [], phrases: [] }),
    result.followUp
      ? findLiveUnreached(ctx, result.followUp.broadcastId)
      : null,
  ]);
  const person = new Map(people.map((row) => [row.id, row]));
  const source = new Map(missed?.people.map((row) => [row.contactId, row]));
  const reason = (id: string): string | null => {
    const known = person.get(id);
    if (!known) return 'No longer in your contacts';
    if (result.followUp && !source.has(id)) return LIVE_ALREADY_REACHED;
    return liveLeftOutReason(known, source.get(id));
  };
  const checked = editLiveRows(result, (item) => {
    const why = item.tick != null && item.ref ? reason(item.ref.id) : null;
    return why
      ? { ...item, tick: undefined, warning: undefined, subtitle: why }
      : item;
  });
  return result.followUp && !missed
    ? { ...checked, followUp: undefined }
    : checked;
}

export async function listLiveResults(
  ctx: SavedContext,
  now: Date = new Date()
): Promise<LiveResultEntry[]> {
  const { data, error } = await ctx.supabase
    .from('copilot_live_results')
    .select('id, task, result, created_at')
    .eq('account_id', ctx.accountId)
    .eq('user_id', ctx.userId)
    .gte('created_at', subDays(now, LIVE_RESULT_DAYS).toISOString())
    .order('created_at', { ascending: false })
    .limit(LIVE_RESULT_HISTORY);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Array<{
    id: string;
    task: string;
    result: LiveResult;
    created_at: string;
  }>;
  const records = await loadRecords(
    ctx,
    rows.map(({ result }) => result)
  );
  return Promise.all(
    rows.map(async ({ id, task, result, created_at }) => ({
      id,
      task,
      at: new Date(created_at).toISOString(),
      result: await withPeopleChecked(ctx, withRecords(result, records)),
    }))
  );
}

export async function clearLiveResults(
  ctx: Pick<SavedContext, 'accountId' | 'userId'>
): Promise<void> {
  const { error } = await supabaseAdmin()
    .from('copilot_live_results')
    .delete()
    .eq('account_id', ctx.accountId)
    .eq('user_id', ctx.userId);
  if (error) throw new Error(error.message);
}

/** Deletes saved results past their period. Returns how many. */
export async function deleteOldLiveResults(
  db: SupabaseClient,
  now: Date = new Date()
): Promise<number> {
  const { count, error } = await db
    .from('copilot_live_results')
    .delete({ count: 'exact' })
    .lt('created_at', subDays(now, LIVE_RESULT_DAYS).toISOString());
  if (error) throw new Error(`copilot_live_results: ${error.message}`);
  return count ?? 0;
}
