import { vi } from 'vitest';

export const CYCLE_END = 1_900_000_000;

export function fakeRazorpay(overrides: Partial<FakeSubscription> = {}) {
  const subscription: FakeSubscription = {
    id: 'sub_live',
    planId: 'plan_team',
    status: 'active',
    method: 'card',
    scheduledPlanId: null,
    endsWithCycle: false,
    faults: [],
    reportsScheduledChanges: true,
    ...overrides,
  };
  const refuse = (description: string) =>
    Response.json({ error: { description } }, { status: 400 });
  const entity = () =>
    Response.json({
      id: subscription.id,
      plan_id: subscription.planId,
      status: subscription.status,
      paid_count: 1,
      current_start: CYCLE_END - 2_592_000,
      current_end: CYCLE_END,
      ...(subscription.reportsScheduledChanges
        ? { has_scheduled_changes: subscription.scheduledPlanId !== null }
        : {}),
    });

  const answer = (method: string, action: string, body: ChangeBody) => {
    if (method === 'GET') return entity();
    if (subscription.status === 'cancelled') {
      return refuse('Subscription is not cancellable in cancelled status.');
    }
    if (subscription.status === 'created') {
      return refuse(
        'Subscription cannot be cancelled since no billing cycle is going on'
      );
    }
    if (
      subscription.scheduledPlanId &&
      action !== '/cancel_scheduled_changes'
    ) {
      return refuse('A change is already scheduled.');
    }
    if (method === 'PATCH') {
      if (!['authenticated', 'active'].includes(subscription.status)) {
        return refuse(
          `Subscription cannot be updated in ${subscription.status} status.`
        );
      }
      if (subscription.method === 'upi') {
        return refuse(
          'subscriptions cannot be updated when payment mode is UPI'
        );
      }
      if (body.schedule_change_at === 'cycle_end') {
        subscription.scheduledPlanId = body.plan_id ?? null;
      } else {
        subscription.planId = body.plan_id ?? '';
      }
      return entity();
    }
    if (action === '/cancel_scheduled_changes') {
      if (!subscription.scheduledPlanId) return refuse('No pending update.');
      subscription.scheduledPlanId = null;
      return entity();
    }
    if (action === '/cancel') {
      if (subscription.endsWithCycle) return refuse('Already cancelled.');
      if (body.cancel_at_cycle_end === 1) subscription.endsWithCycle = true;
      else subscription.status = 'cancelled';
      return entity();
    }
    return refuse(`Unexpected ${method} ${action}`);
  };

  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const action = url.split(subscription.id)[1];
    if (action === undefined) return refuse('The id provided does not exist');
    const body = init.body ? JSON.parse(String(init.body)) : {};
    if (subscription.faults[0]?.on !== `${method} ${action}`.trim()) {
      return answer(method, action, body);
    }
    const { kind = 'unreachable', applied } = subscription.faults.shift()!;
    if (kind === 'refused') return refuse('Request refused');
    if (applied) answer(method, action, body);
    if (kind === 'down') return new Response('Bad gateway', { status: 502 });
    if (kind === 'timeout') await aborted(init.signal);
    throw new TypeError('fetch failed');
  });

  return {
    subscription,
    fetchMock,
    nextCharge: () =>
      subscription.endsWithCycle ||
      ['created', 'cancelled'].includes(subscription.status)
        ? null
        : (subscription.scheduledPlanId ?? subscription.planId),
  };
}

interface ChangeBody {
  plan_id?: string;
  schedule_change_at?: string;
  cancel_at_cycle_end?: number;
}

export interface Fault {
  on: string;
  kind?: 'refused' | 'unreachable' | 'timeout' | 'down';
  /** Razorpay made the change and only its reply was lost. */
  applied?: boolean;
}

/** Never settles without a time limit on the request. */
function aborted(signal: AbortSignal | null | undefined): Promise<never> {
  return new Promise((_resolve, reject) => {
    if (signal?.aborted) reject(signal.reason);
    signal?.addEventListener('abort', () => reject(signal.reason));
  });
}

interface FakeSubscription {
  id: string;
  planId: string;
  status: string;
  method: 'card' | 'upi';
  scheduledPlanId: string | null;
  endsWithCycle: boolean;
  /** Taken in order: a fault waits until every one before it has happened. */
  faults: Fault[];
  reportsScheduledChanges: boolean;
}
