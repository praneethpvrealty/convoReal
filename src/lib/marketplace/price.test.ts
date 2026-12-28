import { describe, expect, it } from 'vitest';

import { isItemCurrency, isItemPrice, parseItemPrice } from './price';

describe('[MKT-001] marketplace item price', () => {
  it.each([
    ['0', 0],
    ['49900', 49900],
    [' 100 ', 100],
  ])('reads %j as a price', (text, price) => {
    expect(parseItemPrice(text)).toBe(price);
  });

  it.each(['', '  ', '-1', '499.50', '1e3', '499 INR', '99999999999'])(
    'refuses %j instead of treating it as free',
    (text) => {
      expect(parseItemPrice(text)).toBeNull();
    }
  );

  it('accepts only whole numbers from an API caller', () => {
    expect(isItemPrice(49900)).toBe(true);
    for (const value of ['49900', 499.5, -1, NaN, Infinity, null]) {
      expect(isItemPrice(value)).toBe(false);
    }
  });

  it('accepts only the currencies the admin screen offers', () => {
    expect(isItemCurrency('INR')).toBe(true);
    expect(isItemCurrency('USD')).toBe(true);
    expect(isItemCurrency('inr')).toBe(false);
  });
});
