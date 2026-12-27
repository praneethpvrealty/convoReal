import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EARNS_RENT_FIELD, propertyEarnsRent } from './earns-rent';
import { toPublicPropertyView } from './location-guard';
import type { Property } from '@/types';

describe('propertyEarnsRent', () => {
  it('[PRP-094] counts a rental income or an ROI above zero', () => {
    expect(propertyEarnsRent({ rental_income: 120000 })).toBe(true);
    expect(propertyEarnsRent({ roi: 6.5 })).toBe(true);
    expect(propertyEarnsRent({ rental_income: 0, roi: 0 })).toBe(false);
    expect(propertyEarnsRent({})).toBe(false);
  });

  it('[PRP-094] counts a rent-roll floor with a monthly rent or a tenant', () => {
    expect(
      propertyEarnsRent({
        floor_tenancies: [
          { floor: 'Ground', monthly_rent: null } as never,
          { floor: '1st', monthly_rent: 90000 } as never,
        ],
      })
    ).toBe(true);
    expect(
      propertyEarnsRent({
        floor_tenancies: [{ floor: 'All', tenant_name: 'Lemon Tree' } as never],
      })
    ).toBe(true);
  });

  it('[PRP-094] ignores a rent roll with no rent and no tenant', () => {
    expect(
      propertyEarnsRent({
        floor_tenancies: [
          { floor: '2nd', monthly_rent: 0, tenant_name: '  ' } as never,
          { floor: '3rd', area_sqft: 4000 } as never,
        ],
      })
    ).toBe(false);
    expect(propertyEarnsRent({ floor_tenancies: [] })).toBe(false);
    expect(propertyEarnsRent({ floor_tenancies: null as never })).toBe(false);
  });

  it('[PRP-094] the database computed field applies the same three conditions', () => {
    const dir = join(process.cwd(), 'supabase/migrations');
    const file = readdirSync(dir).find((name) =>
      name.endsWith('_property_earns_rent.sql')
    );
    expect(file).toBeDefined();
    const sql = readFileSync(join(dir, file!), 'utf8');
    expect(sql).toContain(
      `FUNCTION public.${EARNS_RENT_FIELD}(p public.properties)`
    );
    expect(sql).toContain('p.rental_income');
    expect(sql).toContain('p.roi');
    expect(sql).toContain("floor -> 'monthly_rent'");
    expect(sql).toContain("floor ->> 'tenant_name'");
  });

  it('[PRP-094] trusts an earns_rent flag already computed for the row', () => {
    expect(propertyEarnsRent({ earns_rent: true })).toBe(true);
    expect(propertyEarnsRent({ earns_rent: false, roi: 5 })).toBe(true);
  });

  it('[PRP-094] the public view says whether a listing earns rent without the rent roll', () => {
    const view = toPublicPropertyView(
      {
        id: 'p1',
        type: 'Commercial Building',
        rental_income: null,
        roi: null,
        floor_tenancies: [
          { floor: 'Ground', tenant_name: 'Acme Bank', monthly_rent: 180000 },
        ],
      } as unknown as Property,
      { revealExact: false }
    );
    expect(view.earns_rent).toBe(true);
    expect(view).not.toHaveProperty('floor_tenancies');
  });
});
