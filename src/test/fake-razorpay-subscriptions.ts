import { vi } from 'vitest';

/** `lost`: the cancel is carried out and its answer never arrives.
 *  `late`: the cancel is accepted and carried out some time afterwards. */
type Fault = 'unreachable' | 'down' | 'refused' | 'lost' | 'late';

interface FakeSubscriptions {
  /** Razorpay's own status for each subscription id. */
  statuses: Record<string, string>;
  faults?: Partial<Record<'GET' | 'POST', Fault>>;
  /** Ids already set to end with their billing cycle. */
  endingWithCycle?: string[];
  onCancel?: (id: string) => void;
}

const refuse = (description: string) =>
  Response.json({ error: { description } }, { status: 400 });

/** Razorpay's subscription endpoints, following the refusals it documents. */
export function fakeRazorpaySubscriptions({
  statuses,
  faults = {},
  endingWithCycle = [],
  onCancel,
}: FakeSubscriptions) {
  const cancelled: { id: string; atCycleEnd: boolean }[] = [];
  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    const match =
      /^https:\/\/api\.razorpay\.com\/v1\/subscriptions\/(.+)$/.exec(url);
    if (!match) throw new Error(`unexpected request to ${url}`);
    const [id, action] = match[1].split('/');
    const method = init.method as 'GET' | 'POST';
    const fault = faults[method];
    if (fault === 'unreachable') throw new TypeError('fetch failed');
    if (fault === 'down') return new Response('Bad gateway', { status: 502 });
    if (fault === 'refused') return refuse('Request refused');

    const status = statuses[id];
    if (!status) return refuse('The id provided does not exist');
    if (method === 'GET') {
      return Response.json({ id, status, has_scheduled_changes: false });
    }
    if (action !== 'cancel') return refuse(`Unexpected ${method} ${action}`);

    const { cancel_at_cycle_end: atCycleEnd } = JSON.parse(String(init.body));
    if (['cancelled', 'completed', 'expired'].includes(status)) {
      return refuse(`Subscription is not cancellable in ${status} status.`);
    }
    if (endingWithCycle.includes(id)) return refuse('Already cancelled.');
    if (atCycleEnd && ['created', 'authenticated'].includes(status)) {
      return refuse(
        'Subscription cannot be cancelled since no billing cycle is going on'
      );
    }
    onCancel?.(id);
    cancelled.push({ id, atCycleEnd: !!atCycleEnd });
    if (!atCycleEnd && fault !== 'late') statuses[id] = 'cancelled';
    if (fault === 'lost') {
      throw new DOMException('The operation timed out', 'TimeoutError');
    }
    return Response.json({ id, status: statuses[id] });
  });
  return { fetchMock, cancelled, statuses };
}

export function stubRazorpayKeys() {
  vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_test');
  vi.stubEnv('RAZORPAY_KEY_SECRET', 'secret');
}
