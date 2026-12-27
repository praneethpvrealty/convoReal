import { describe, expect, it } from 'vitest';

import { formatConnectedWhen } from './connected-apps';

describe('formatConnectedWhen', () => {
  it('reads a missing or unreadable date as Never', () => {
    expect(formatConnectedWhen(null)).toBe('Never');
    expect(formatConnectedWhen('not a date')).toBe('Never');
  });

  it('shows the day in India, not in UTC', () => {
    expect(formatConnectedWhen('2026-12-11T20:00:00Z')).toBe('12 Dec 2026');
  });
});
