export const MATCH_BUYER_CLASSIFICATIONS = ['Buyer', 'Owner & Buyer'];

export const MATCH_POOL_CLASSIFICATIONS = [
  ...MATCH_BUYER_CLASSIFICATIONS,
  'Agent',
];

export function inMatchPool(
  classification: string | null | undefined
): boolean {
  return MATCH_POOL_CLASSIFICATIONS.includes(classification ?? '');
}
