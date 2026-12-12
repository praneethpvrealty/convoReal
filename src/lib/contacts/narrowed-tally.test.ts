import { describe, expect, it } from 'vitest';

import { narrowedLiveTotal } from './narrowed-tally';

describe('[CTM-013] the Enquired for chip count', () => {
  it('is every unarchived contact of the narrowed list: Active plus Needs Review', () => {
    expect(narrowedLiveTotal({ active: 9, pendingReview: 3 })).toBe(12);
    expect(narrowedLiveTotal({ active: 0, pendingReview: 0 })).toBe(0);
  });

  it('is absent while the tally is unknown, so the chip keeps its label alone', () => {
    expect(narrowedLiveTotal(null)).toBeUndefined();
    expect(narrowedLiveTotal(undefined)).toBeUndefined();
  });
});
