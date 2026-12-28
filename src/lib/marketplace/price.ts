export const ITEM_CURRENCIES = ['INR', 'USD'] as const;

export const ITEM_PRICE_ERROR =
  'Enter the price as a whole number of paise or cents, for example 49900 for 499.00. Use 0 for a free item.';

export const ITEM_CURRENCY_ERROR = `Currency must be ${ITEM_CURRENCIES.join(' or ')}.`;

export const TEMPLATE_PRICE_ERROR =
  'Built-in templates are free to every workspace, so they cannot have a price. To sell a flow, build your own and publish it as an existing flow.';

const MAX_ITEM_PRICE = 2_147_483_647;

export function isItemPrice(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_ITEM_PRICE
  );
}

export function isItemCurrency(
  value: unknown
): value is (typeof ITEM_CURRENCIES)[number] {
  return ITEM_CURRENCIES.some((currency) => currency === value);
}

export function parseItemPrice(text: string): number | null {
  const digits = text.trim();
  if (!/^\d+$/.test(digits)) return null;
  const price = Number(digits);
  return isItemPrice(price) ? price : null;
}
