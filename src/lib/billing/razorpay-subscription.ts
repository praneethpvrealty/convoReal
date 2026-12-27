import { UserFacingError } from '@/lib/auth/account';
import { getRazorpayCredentials } from '@/lib/marketplace/razorpay';
import { logText } from '@/lib/whatsapp/inbound/log-text';

const REQUEST_TIMEOUT_MS = 8_000;
const MOCK_ID_PREFIX = 'sub_mock_';

/** False for the placeholder a plan activated without Razorpay keys carries. */
export function isRazorpaySubscriptionId(
  id: string | null | undefined
): id is string {
  return !!id && !id.startsWith(MOCK_ID_PREFIX);
}

/** Razorpay gave no usable answer, so the same request can be sent again. */
export class RazorpayUnreachableError extends UserFacingError {
  constructor() {
    super(
      'Razorpay could not be reached, so nothing was changed. Please try again in a few minutes.',
      502
    );
    this.name = 'RazorpayUnreachableError';
  }
}

/** Razorpay answered, and the answer was no. */
export class RazorpayRefusedError extends UserFacingError {
  constructor() {
    super(
      'Razorpay did not accept this change, so your plan stays as it is. Please try again, or contact us if it keeps happening.',
      502
    );
    this.name = 'RazorpayRefusedError';
  }
}

async function callRazorpay(
  subscriptionId: string,
  method: 'GET' | 'POST',
  action = '',
  body?: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const credentials = getRazorpayCredentials();
  if (!credentials) throw new Error('Razorpay is not configured');
  const auth = Buffer.from(
    `${credentials.keyId}:${credentials.keySecret}`
  ).toString('base64');
  const res = await fetch(
    `https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(subscriptionId)}${action}`,
    {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${auth}`,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ...(body ? { body: JSON.stringify(body) } : {}),
    }
  ).catch((err: unknown) => {
    console.error('[billing] Razorpay could not be reached:', err);
    throw new RazorpayUnreachableError();
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.ok) return json;

  const description = (json.error as { description?: unknown } | undefined)
    ?.description;
  console.error(
    `[billing] Razorpay answered ${res.status} to ${method} ${logText(subscriptionId)}${action}: ${logText(description)}`
  );
  throw res.status >= 500 || res.status === 429
    ? new RazorpayUnreachableError()
    : new RazorpayRefusedError();
}

export async function getSubscriptionStatus(
  subscriptionId: string
): Promise<string> {
  const { status } = await callRazorpay(subscriptionId, 'GET');
  if (typeof status !== 'string') throw new RazorpayUnreachableError();
  return status;
}

export async function cancelAtCycleEnd(subscriptionId: string): Promise<void> {
  await callRazorpay(subscriptionId, 'POST', '/cancel', {
    cancel_at_cycle_end: 1,
  });
}

export async function cancelNow(subscriptionId: string): Promise<void> {
  await callRazorpay(subscriptionId, 'POST', '/cancel', {
    cancel_at_cycle_end: 0,
  });
}
