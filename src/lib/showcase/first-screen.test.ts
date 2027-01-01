import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Property } from '@/types';
import {
  LISTINGS_PER_BATCH,
  catalogueOverview,
  splitFirstScreen,
} from './first-screen';

const NOW = Date.UTC(2026, 11, 23);
const DAY = 24 * 60 * 60 * 1000;

const listing = (index: number, extra: Partial<Property> = {}) =>
  ({
    id: `p-${index}`,
    title: `Listing ${index}`,
    type: index % 2 ? 'Villa' : 'Commercial Land',
    status: 'Available',
    listing_type: 'Sale',
    price: 10_000_000,
    city: 'Bengaluru',
    images: [`property-images/${index}.jpg`],
    property_code: `PROP-${index}`,
    created_at: new Date(NOW - index * DAY).toISOString(),
    ...extra,
  }) as unknown as Property;

const catalogue = Array.from({ length: 60 }, (_, i) => listing(i + 1));
const split = (
  properties: Property[],
  keepKeys: Array<string | null | undefined> = []
) =>
  splitFirstScreen(properties, {
    siteName: 'Acme',
    settings: null,
    dealFloor: true,
    keepKeys,
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('splitFirstScreen', () => {
  it('[PRP-100] sends a small catalogue whole', () => {
    const small = catalogue.slice(0, 24);
    expect(split(small)).toEqual({ properties: small });
  });

  it('[PRP-100] sends the newest available batch and the featured picks, with totals for every listing', () => {
    const rows = [
      listing(0, { status: 'Under Contract', images: [] }),
      ...catalogue,
    ];
    const { properties, overview } = split(rows);
    const ids = properties.map((p) => p.id);
    for (let i = 1; i <= LISTINGS_PER_BATCH; i++) {
      expect(ids).toContain(`p-${i}`);
    }
    expect(ids).not.toContain('p-0');
    expect(ids).toContain(overview!.featuredId);
    expect(ids).toEqual(expect.arrayContaining(overview!.newPreviewIds));
    expect(ids.length).toBeLessThan(20);
    expect(overview).toEqual(catalogueOverview(rows, 'Acme', null, true));
    expect(overview!.total).toBe(61);
  });

  it('[PRP-100] keeps the listings the link names, by id or code, on the first screen', () => {
    const ids = split(catalogue, ['p-58', 'prop-60', null]).properties.map(
      (p) => p.id
    );
    expect(ids).toEqual(expect.arrayContaining(['p-58', 'p-60']));
  });

  it('[PRP-100] releases the whole catalogue only after the first render', async () => {
    const settled = vi.fn();
    const { catalogue: rest } = split(catalogue);
    void rest!.then(settled);
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    expect(settled).toHaveBeenCalledWith(catalogue);
  });
});

describe('[PRP-106] introduction and specialities in the overview', () => {
  const settings = {
    public_business_description: '  Land and income property specialists.  ',
    public_property_expertise: ['Residential villas', 'Warehouses'],
  } as unknown as Parameters<typeof catalogueOverview>[2];

  it('carries the workspace’s own introduction and matching specialities on Deal Floor', () => {
    const overview = catalogueOverview(catalogue, 'Acme', settings, true);
    expect(overview.introduction).toBe('Land and income property specialists.');
    expect(overview.specialities).toEqual([
      { label: 'Residential villas', count: 30 },
    ]);
  });

  it('carries neither without a written introduction or listed specialities', () => {
    const overview = catalogueOverview(catalogue, 'Acme', null, true);
    expect(overview.introduction).toBeNull();
    expect(overview.specialities).toEqual([]);
  });

  it('carries neither on another design', () => {
    const overview = catalogueOverview(catalogue, 'Acme', settings, false);
    expect(overview.introduction).toBeNull();
    expect(overview.specialities).toEqual([]);
  });
});
