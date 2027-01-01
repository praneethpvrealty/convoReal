import { describe, expect, it } from 'vitest';
import { chargeFor } from './gst';

describe('[BIL-014] what a credit pack or a paid flow costs', () => {
  it.each([
    [9_900, 1_782, 11_682],
    [19_900, 3_582, 23_482],
    [49_900, 8_982, 58_882],
    [99_900, 17_982, 117_882],
  ])('adds 18%% GST to %i paise', (price, gst, total) => {
    expect(chargeFor(price, 'INR')).toEqual({
      price,
      gstPercent: 18,
      gst,
      total,
    });
  });

  it('never charges a part of a paisa', () => {
    const { gst, total } = chargeFor(9_999, 'INR');
    expect([gst, total]).toEqual([1_800, 11_799]);
  });

  it.each(['USD', 'GBP', 'EUR', 'AED', 'SGD', 'AUD'])(
    'charges a price in %s as listed',
    (currency) => {
      expect(chargeFor(1_199, currency)).toEqual({
        price: 1_199,
        gstPercent: 0,
        gst: 0,
        total: 1_199,
      });
    }
  );
});
