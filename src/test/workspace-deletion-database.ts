import { memorySupabase } from './memory-supabase';

type Tables = Record<string, Record<string, unknown>[]>;

function razorpaySubscriptions(tables: Tables, accountId: unknown): string[] {
  const own = (table: string) =>
    (tables[table] ?? []).filter((row) => row.account_id === accountId);
  const ids = [
    ...own('subscriptions').map((row) => row.razorpay_subscription_id),
    ...own('subscription_events')
      .filter((row) => row.event_type === 'subscription_created')
      .map((row) => row.razorpay_event_id),
  ].filter((id): id is string => !!id && !String(id).startsWith('sub_mock_'));
  return [...new Set(ids)];
}

/** What Postgres does when an accounts row is deleted: either it refuses and
 *  nothing changes, or the subscriptions are queued and their rows go too.
 *  Follows the subscription_cancellation_queue migration. */
export function workspaceDeletionDatabase(
  tables: Tables,
  { refusal }: { refusal?: { code: string; message: string } | null } = {}
) {
  const db = memorySupabase(tables, {
    workspace_razorpay_subscriptions: ({ p_account_id }) =>
      razorpaySubscriptions(tables, p_account_id).map((id) => ({
        razorpay_subscription_id: id,
      })),
  });

  const deleteAccount = async (_column: string, accountId: unknown) => {
    if (refusal) return { error: refusal };
    const exists = tables.accounts.some((row) => row.id === accountId);
    if (!exists) return { error: null };
    await db.from('subscription_cancellations').insert(
      razorpaySubscriptions(tables, accountId).map((id) => ({
        account_id: accountId,
        razorpay_subscription_id: id,
        ends_at: null,
        attempts: 0,
        next_attempt_at: new Date().toISOString(),
        last_error: null,
      }))
    );
    tables.accounts = tables.accounts.filter((row) => row.id !== accountId);
    for (const child of ['profiles', 'subscriptions', 'subscription_events']) {
      tables[child] = (tables[child] ?? []).filter(
        (row) => row.account_id !== accountId
      );
    }
    return { error: null };
  };

  return {
    ...db,
    from: (table: string) =>
      table === 'accounts'
        ? { ...db.from(table), delete: () => ({ eq: deleteAccount }) }
        : db.from(table),
  };
}
