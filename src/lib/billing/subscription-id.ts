const MOCK_ID_PREFIX = 'sub_mock_';

/** False for the placeholder a plan activated without Razorpay keys carries. */
export function isRazorpaySubscriptionId(
  id: string | null | undefined
): id is string {
  return !!id && !id.startsWith(MOCK_ID_PREFIX);
}
