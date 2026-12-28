import { describe, expect, it } from 'vitest';

import { keptDealsMessage } from './invoice-block';

describe('[INV-010] what a Journey removal says about the deals it kept', () => {
  it('says nothing about invoices when none was involved', () => {
    expect(keptDealsMessage(0, 2)).toBeNull();
  });

  it.each([
    [1, 0, /^One deal was kept because it has an invoice .* lost instead\.$/],
    [3, 0, /^3 deals were kept because they have invoices .* lost instead\.$/],
    [1, 1, / 1 more could not be deleted\. Open that deal to try again\.$/],
    [1, 2, / 2 more could not be deleted\. Open those deals to try again\.$/],
  ])('explains %i kept and %i failed', (kept, failed, expected) => {
    expect(keptDealsMessage(kept, failed)).toMatch(expected);
  });
});
