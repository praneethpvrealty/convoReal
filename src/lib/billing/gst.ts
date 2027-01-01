/** Added to our listed rupee prices. A whole percent. */
export const GST_PERCENT = 18;

/** Every amount is in the currency's smallest unit. */
export interface Charge {
  price: number;
  gstPercent: number;
  gst: number;
  /** What the customer pays. */
  total: number;
}

/** Prices in other currencies are charged as listed: how those sales are taxed
 *  has not been decided. */
export function chargeFor(price: number, currency: string): Charge {
  const gstPercent = currency === 'INR' ? GST_PERCENT : 0;
  const gst = Math.round((price * gstPercent) / 100);
  return { price, gstPercent, gst, total: price + gst };
}
