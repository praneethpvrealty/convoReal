/**
 * The Showcase Pulse viewed-listings sort, period and row shape (PLS-005,
 * PLS-019, PLS-020), shared at runtime by web and mobile. The mobile app bundles this file
 * through `@shared/`, so it must stay free of imports.
 */

export type PulseListingSort =
  'visitors_desc' | 'views_desc' | 'views_asc' | 'recent_desc' | 'recent_asc';

export const DEFAULT_PULSE_LISTING_SORT: PulseListingSort = 'visitors_desc';

export const PULSE_LISTING_SORTS: ReadonlyArray<{
  key: PulseListingSort;
  label: string;
}> = [
  { key: 'visitors_desc', label: 'Most visitors' },
  { key: 'views_desc', label: 'Most views' },
  { key: 'views_asc', label: 'Fewest views' },
  { key: 'recent_desc', label: 'Latest viewed' },
  { key: 'recent_asc', label: 'Earliest viewed' },
];

export type PulseListingPeriod = '7d' | '30d' | 'all';

export const DEFAULT_PULSE_LISTING_PERIOD: PulseListingPeriod = '30d';

export const PULSE_LISTING_PERIODS: ReadonlyArray<{
  key: PulseListingPeriod;
  label: string;
  days: number | null;
}> = [
  { key: '7d', label: '7 days', days: 7 },
  { key: '30d', label: '30 days', days: 30 },
  { key: 'all', label: 'All time', days: null },
];

export function pulseListingPeriodDays(
  period: PulseListingPeriod
): number | null {
  return PULSE_LISTING_PERIODS.find((option) => option.key === period)!.days;
}

export function pulseListingsEmptyText(period: PulseListingPeriod): string {
  const days = pulseListingPeriodDays(period);
  return days === null
    ? 'No properties viewed yet.'
    : `No properties viewed in the last ${days} days.`;
}

export const PULSE_LISTINGS_HIDDEN_STORAGE_KEY = 'pulse_viewed_listings_hidden';

export function parsePulseListingsHidden(stored: string | null): boolean {
  return stored === '1';
}

export function serializePulseListingsHidden(hidden: boolean): string {
  return hidden ? '1' : '0';
}

export interface PulseViewedListing {
  propertyId: string;
  title: string;
  propertyCode: string | null;
  price: number | null;
  viewsCount: number;
  uniqueViewsCount: number;
  lastViewedAt: string;
}

export interface PulseViewedListingRow {
  property_id: string;
  title: string;
  property_code: string | null;
  price: number | null;
  views_count: number;
  unique_views_count: number;
  last_viewed_at: string;
}

export function toPulseViewedListing(
  row: PulseViewedListingRow
): PulseViewedListing {
  return {
    propertyId: row.property_id,
    title: row.title,
    propertyCode: row.property_code,
    price: row.price,
    viewsCount: Number(row.views_count),
    uniqueViewsCount: Number(row.unique_views_count),
    lastViewedAt: row.last_viewed_at,
  };
}

export interface PulseListingCount {
  kind: 'visitors' | 'views';
  text: string;
}

function countText(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

export function pulseListingCounts(
  listing: Pick<PulseViewedListing, 'viewsCount' | 'uniqueViewsCount'>,
  sort: PulseListingSort
): [PulseListingCount, PulseListingCount] {
  const visitors: PulseListingCount = {
    kind: 'visitors',
    text: countText(listing.uniqueViewsCount, 'unique visitor'),
  };
  const views: PulseListingCount = {
    kind: 'views',
    text: countText(listing.viewsCount, 'view'),
  };
  return sort === 'views_desc' || sort === 'views_asc'
    ? [views, visitors]
    : [visitors, views];
}
