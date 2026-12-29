import { describe, expect, it } from 'vitest';

import { inMatchPool } from './match-pool';

describe('[PRP-106] match pool', () => {
  it.each(['Buyer', 'Owner & Buyer', 'Agent'])('ranks %s contacts', (value) => {
    expect(inMatchPool(value)).toBe(true);
  });

  it.each(['Owner', 'Seller', 'Developer', 'Others', null, undefined])(
    'leaves out %s contacts',
    (value) => {
      expect(inMatchPool(value)).toBe(false);
    }
  );
});
