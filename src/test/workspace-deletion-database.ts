import { memorySupabase } from './memory-supabase';

type Tables = Record<string, Record<string, unknown>[]>;

function razorpaySubscriptions(tables: Tables, accountId: unknown) {
  const own = (table: string) =>
    (tables[table] ?? []).filter((row) => row.account_id === accountId);
  const endsAt = new Map<unknown, unknown>();
  for (const row of own('subscriptions')) {
    endsAt.set(
      row.razorpay_subscription_id,
      row.canceled_at &&
        String(row.canceled_at) >= String(row.current_period_start)
        ? row.current_period_end
        : null
    );
  }
  for (const row of own('subscription_events')) {
    const id = row.razorpay_event_id;
    if (row.event_type === 'subscription_created' && !endsAt.has(id)) {
      endsAt.set(id, null);
    }
  }
  return [...endsAt]
    .filter(([id]) => !!id && !String(id).startsWith('sub_mock_'))
    .map(([id, ends_at]) => ({ razorpay_subscription_id: id, ends_at }));
}

/** What Postgres does when an accounts row is deleted: either it refuses and
 *  nothing changes, or the subscriptions are queued and their rows go too.
 *  With `answerLost` the delete is carried out and reported as failed.
 *  Follows the subscription_cancellation_queue migration. */
export function workspaceDeletionDatabase(
  tables: Tables,
  {
    refusal,
    answerLost,
  }: {
    refusal?: { code: string; message: string } | null;
    answerLost?: boolean;
  } = {}
) {
  const db = memorySupabase(tables, {
    workspace_razorpay_subscriptions: ({ p_account_id }) =>
      razorpaySubscriptions(tables, p_account_id),
  });

  const deleteAccount = async (_column: string, accountId: unknown) => {
    if (refusal) return { error: refusal };
    const exists = tables.accounts.some((row) => row.id === accountId);
    if (!exists) return { error: null };
    await db.from('subscription_cancellations').insert(
      razorpaySubscriptions(tables, accountId).map((subscription) => ({
        account_id: accountId,
        ...subscription,
        attempts: 0,
        next_attempt_at: new Date().toISOString(),
        last_error: null,
        stuck: false,
      }))
    );
    tables.accounts = tables.accounts.filter((row) => row.id !== accountId);
    for (const child of ['profiles', 'subscriptions', 'subscription_events']) {
      tables[child] = (tables[child] ?? []).filter(
        (row) => row.account_id !== accountId
      );
    }
    if (answerLost) return { error: { code: '', message: 'fetch failed' } };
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
