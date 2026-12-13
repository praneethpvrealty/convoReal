import { describe, expect, it } from 'vitest';

import {
  attemptSource,
  conversionPercent,
  funnelSince,
  funnelTotals,
  parseFunnelWindow,
  rankSources,
  type FunnelSourceRow,
} from './signup-funnel';

const row = (
  source: string,
  counts: Partial<FunnelSourceRow> = {}
): FunnelSourceRow => ({
  source,
  medium: null,
  campaign: null,
  landed: 0,
  submitted: 0,
  failed: 0,
  succeeded: 0,
  ...counts,
});

describe('[ORG-003] sign-up funnel', () => {
  it('reads the window from the query, defaulting to 30 days', () => {
    expect(parseFunnelWindow('7')).toBe('7');
    expect(parseFunnelWindow('all')).toBe('all');
    expect(parseFunnelWindow('365')).toBe('30');
    expect(parseFunnelWindow(null)).toBe('30');
  });

  it('turns a window into a start time, none for all time', () => {
    const now = new Date('2026-12-13T00:00:00Z');
    expect(funnelSince('7', now)).toBe('2026-12-06T00:00:00.000Z');
    expect(funnelSince('all', now)).toBe(null);
  });

  it('sums every source into the headline counts', () => {
    expect(
      funnelTotals([
        row('direct', { landed: 20, submitted: 4, failed: 1, succeeded: 3 }),
        row('showcase', { landed: 5, submitted: 2, succeeded: 2 }),
      ])
    ).toEqual({ landed: 25, submitted: 6, failed: 1, succeeded: 5 });
  });

  it('reads a rate with nothing to divide by as no rate, not 0%', () => {
    expect(conversionPercent(0, 0)).toBe(null);
    expect(conversionPercent(1, 3)).toBe(33);
    expect(conversionPercent(0, 4)).toBe(0);
  });

  it('ranks sources by sign-ups, then visits', () => {
    expect(
      rankSources([
        row('direct', { landed: 30, succeeded: 1 }),
        row('instagram', { landed: 8, succeeded: 3 }),
        row('showcase', { landed: 12, succeeded: 1 }),
      ]).map((r) => r.source)
    ).toEqual(['instagram', 'direct', 'showcase']);
  });

  it('names an attempt by its tag, else its referrer, else direct', () => {
    expect(
      attemptSource({ utm_source: 'showcase', source_host: 'x.convoreal.com' })
    ).toBe('showcase');
    expect(
      attemptSource({ utm_source: null, source_host: 'l.instagram.com' })
    ).toBe('l.instagram.com');
    expect(attemptSource({ utm_source: null, source_host: null })).toBe(
      'direct'
    );
  });
});
