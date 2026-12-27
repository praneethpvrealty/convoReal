import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PULSE_LISTING_PERIOD,
  PULSE_LISTING_PERIODS,
  PULSE_LISTING_SORTS,
  parsePulseListingsHidden,
  pulseListingCounts,
  pulseListingPeriodDays,
  pulseListingsEmptyText,
  serializePulseListingsHidden,
} from './viewed-listings';

const migration = readFileSync(
  resolve(
    __dirname,
    '../../../supabase/migrations/20261225090445_pulse_viewed_listings_period.sql'
  ),
  'utf8'
);

describe('[PLS-005] each row leads with the count the list is ranked by', () => {
  const listing = { viewsCount: 52, uniqueViewsCount: 1 };

  it('leads with views under the views sorts and with visitors otherwise', () => {
    for (const { key } of PULSE_LISTING_SORTS) {
      const [lead, second] = pulseListingCounts(listing, key);
      const viewsFirst = key === 'views_desc' || key === 'views_asc';
      expect(lead.kind).toBe(viewsFirst ? 'views' : 'visitors');
      expect(second.kind).toBe(viewsFirst ? 'visitors' : 'views');
    }
  });

  it('words each count in the singular or plural', () => {
    expect(
      pulseListingCounts(listing, 'visitors_desc').map((count) => count.text)
    ).toEqual(['1 unique visitor', '52 views']);
    expect(
      pulseListingCounts(
        { viewsCount: 1, uniqueViewsCount: 3 },
        'views_desc'
      ).map((count) => count.text)
    ).toEqual(['1 view', '3 unique visitors']);
  });
});

describe('[PLS-019] viewed listings period', () => {
  it('offers 7 days, 30 days and all time, opening on 30 days', () => {
    expect(PULSE_LISTING_PERIODS.map((option) => option.key)).toEqual([
      '7d',
      '30d',
      'all',
    ]);
    expect(DEFAULT_PULSE_LISTING_PERIOD).toBe('30d');
    expect(pulseListingPeriodDays('7d')).toBe(7);
    expect(pulseListingPeriodDays('30d')).toBe(30);
    expect(pulseListingPeriodDays('all')).toBeNull();
  });

  it('says which period came back empty', () => {
    expect(pulseListingsEmptyText('7d')).toBe(
      'No properties viewed in the last 7 days.'
    );
    expect(pulseListingsEmptyText('all')).toBe('No properties viewed yet.');
  });

  it('bounds the views by the period in the database, before ranking and the limit', () => {
    const where = migration.indexOf('p_days IS NULL');
    expect(where).toBeGreaterThan(-1);
    expect(migration).toContain(
      'e.created_at >= now() - make_interval(days => GREATEST(p_days, 1))'
    );
    expect(where).toBeLessThan(migration.indexOf('GROUP BY'));
    expect(migration.indexOf('ORDER BY')).toBeLessThan(
      migration.indexOf('LIMIT LEAST(GREATEST(p_limit, 1), 500)')
    );
  });

  it('ranks by unique visitors unless another sort is asked for', () => {
    const order = migration.slice(
      migration.indexOf('ORDER BY'),
      migration.indexOf('LIMIT')
    );
    for (const { key } of PULSE_LISTING_SORTS) {
      if (key !== 'visitors_desc') expect(order).toContain(`'${key}'`);
    }
    const fallback = order.slice(order.lastIndexOf('END'));
    expect(fallback).toMatch(
      /count\(DISTINCT e\.session_key\) DESC,\s+count\(\*\) DESC,\s+max\(e\.created_at\) DESC,\s+p\.id/
    );
  });

  it('is member-guarded, scoped to the account and granted to signed-in members only', () => {
    expect(migration).toContain('SECURITY DEFINER');
    expect(migration).toContain('SET search_path = public');
    expect(migration).toContain('AND is_account_member(p_account_id)');
    expect(migration).toContain('WHERE e.account_id = p_account_id');
    expect(migration).toContain('AND p.account_id = p_account_id');
    expect(migration).toMatch(
      /REVOKE ALL ON FUNCTION public\.pulse_viewed_listings\([^)]*\) FROM PUBLIC, anon/
    );
    expect(migration).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.pulse_viewed_listings\([^)]*\) TO authenticated/
    );
    expect(migration).not.toMatch(/TO anon/);
    expect(migration).not.toMatch(/\bDROP\b/);
    expect(migration).not.toContain('pulse_viewed_properties(');
  });
});

describe('[PLS-020] remembered hide choice', () => {
  it('shows the panel unless hiding was stored', () => {
    expect(parsePulseListingsHidden(null)).toBe(false);
    expect(parsePulseListingsHidden('garbage')).toBe(false);
    expect(parsePulseListingsHidden(serializePulseListingsHidden(false))).toBe(
      false
    );
    expect(parsePulseListingsHidden(serializePulseListingsHidden(true))).toBe(
      true
    );
  });
});
