import type { LiveEntity } from './catalog';
import type { LiveRecordQuery } from './records';

export interface LiveListLink {
  params: Record<string, string>;
  /** Every condition of the query is on the link, so the screen matches it. */
  exact: boolean;
}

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
  const search: string[] = [];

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
        search.push(`${bedrooms} BHK`);
        continue;
      }
      if (['type', 'project', 'city'].includes(name) && words(value)) {
        search.push(words(value));
        continue;
      }
    }
    exact = false;
  }

  if (text) {
    if (entity.key === 'contacts' || entity.key === 'properties') {
      search.push(text);
    } else exact = false;
  }
  if (search.length) params.search = search.join(' ').slice(0, 80);
  return { params, exact };
}
