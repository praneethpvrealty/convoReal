import {
  LEGACY_RESIDENTIAL_LAND_PLOT,
  PROPERTY_TYPE_GROUPS,
} from '@/lib/inventory/property-options';
import { parsePropertyQuery } from '@/lib/search-parser';
import type { LiveEntity } from './catalog';
import type { LiveRecordQuery } from './records';

export interface LiveListLink {
  params: Record<string, string>;
  /** Every condition of the query is on the link, so the screen matches it. */
  exact: boolean;
}

const SEARCH_MAX = 80;

const CLASSIFICATIONS = [
  'Owner',
  'Seller',
  'Buyer',
  'Agent',
  'Developer',
  'Others',
];

function words(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function typesMatching(value: string): string[] {
  const wanted = value.toLowerCase();
  return [
    LEGACY_RESIDENTIAL_LAND_PLOT,
    ...PROPERTY_TYPE_GROUPS.flatMap((group) =>
      group.options.map((option) => option.value)
    ),
  ].filter((type) => type.toLowerCase().includes(wanted));
}

/** Whether Inventory's search box reads the words back as these conditions. */
function inventoryReads(
  search: string,
  wanted: { bedrooms: number | null; type: string }
): boolean {
  const parsed = parsePropertyQuery(search);
  const types = wanted.type ? typesMatching(wanted.type) : [];
  return (
    parsed.bedrooms === wanted.bedrooms &&
    parsed.types.length === types.length &&
    types.every((type) => parsed.types.includes(type)) &&
    parsed.minPrice === null &&
    parsed.maxPrice === null &&
    parsed.minArea === null &&
    parsed.maxArea === null &&
    parsed.listingType === null &&
    parsed.listingSource === null &&
    !parsed.rentYielding
  );
}

export function liveListLink(
  entity: LiveEntity,
  query: Pick<LiveRecordQuery, 'text' | 'filters'>
): LiveListLink {
  const params: Record<string, string> = {};
  const text = words(query.text);
  const filters = Object.entries(query.filters ?? {}).filter(
    ([, value]) => value != null && value !== ''
  );
  let exact = true;
  let bedroomCount: number | null = null;
  let type = '';
  const search: string[] = [];
  const phrases: string[] = [];

  for (const [name, value] of filters) {
    if (entity.key === 'contacts' && name === 'classification') {
      const known = CLASSIFICATIONS.find(
        (item) => item.toLowerCase() === words(value).toLowerCase()
      );
      if (known) {
        params.classification = known;
        continue;
      }
    }
    if (entity.key === 'properties') {
      const bedrooms = Number(value);
      if (name === 'bedrooms' && Number.isInteger(bedrooms) && bedrooms > 0) {
        bedroomCount = bedrooms;
        search.push(`${bedrooms} BHK`);
        continue;
      }
      if (name === 'type' && words(value)) {
        const alone = parsePropertyQuery(words(value));
        if (
          !alone.remainingSearch &&
          inventoryReads(words(value), { bedrooms: null, type: words(value) })
        ) {
          type = words(value);
          search.push(type);
        } else exact = false;
        continue;
      }
      if (name === 'project' || name === 'city') {
        if (words(value)) phrases.push(words(value));
        continue;
      }
    }
    exact = false;
  }

  if (text) {
    if (entity.key === 'contacts' || entity.key === 'properties') {
      phrases.push(text);
    } else exact = false;
  }
  // The list screens match the free words as one phrase in one field, so two
  // of them joined would find nothing.
  if (phrases[0]) search.push(phrases[0]);
  if (phrases.length > 1) exact = false;
  const joined = search.join(' ');
  if (joined.length > SEARCH_MAX) exact = false;
  if (
    entity.key === 'properties' &&
    joined &&
    !inventoryReads(joined, { bedrooms: bedroomCount, type })
  ) {
    exact = false;
  }
  if (joined) params.search = joined.slice(0, SEARCH_MAX);
  return { params, exact };
}
