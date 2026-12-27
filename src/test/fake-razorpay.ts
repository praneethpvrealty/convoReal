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
    unreachableOnce: [],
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
      has_scheduled_changes: subscription.scheduledPlanId !== null,
    });

  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    const action = url.split(subscription.id)[1];
    const body = init.body ? JSON.parse(String(init.body)) : {};
    if (action === undefined) return refuse('The id provided does not exist');
    if (init.method === 'GET') return entity();
    const fault = subscription.unreachableOnce.indexOf(
      `${init.method} ${action}`.trim()
    );
    if (fault >= 0) {
      subscription.unreachableOnce.splice(fault, 1);
      throw new TypeError('fetch failed');
    }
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
    if (init.method === 'PATCH') {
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
        subscription.scheduledPlanId = body.plan_id;
      } else {
        subscription.planId = body.plan_id;
      }
      return entity();
    }
    if (action === '/cancel_scheduled_changes') {
      if (!subscription.scheduledPlanId) return refuse('No pending update.');
      subscription.scheduledPlanId = null;
      return entity();
    }
    if (action === '/cancel' && body.cancel_at_cycle_end === 1) {
      if (subscription.endsWithCycle) return refuse('Already cancelled.');
      subscription.endsWithCycle = true;
      return entity();
    }
    return refuse(`Unexpected ${init.method} ${action}`);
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

interface FakeSubscription {
  id: string;
  planId: string;
  status: string;
  method: 'card' | 'upi';
  scheduledPlanId: string | null;
  endsWithCycle: boolean;
  unreachableOnce: string[];
}
