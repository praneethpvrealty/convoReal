import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isListingHidden, listingForBuyer } from './listing-hold';

const HELD_AT = '2026-12-30T05:00:00.000Z';

describe('[SAF-005] a listing as a buyer may hear of it', () => {
  it('is left exactly as it is when it is not hidden', () => {
    const listing = {
      title: 'Lotus Court Villa',
      status: 'Available',
      moderation_hold_at: null,
    };
    expect(listingForBuyer(listing)).toBe(listing);
    expect(isListingHidden(listing)).toBe(false);
    expect(isListingHidden(null)).toBe(false);
  });

  it('keeps its id and loses everything that names or shows it when hidden', () => {
    const seen = listingForBuyer({
      id: 'p-1',
      title: 'Lotus Court Villa',
      property_code: 'PROP-77',
      status: 'Available',
      is_published: false,
      bedrooms: 4,
      location: '80 Feet Road',
      sublocality: 'Koramangala',
      city: 'Bengaluru',
      images: ['lotus.jpg'],
      video_url: 'lotus.mp4',
      moderation_hold_at: HELD_AT,
    });
    expect(seen).toEqual({
      id: 'p-1',
      title: '',
      property_code: null,
      status: 'Archived',
      is_published: false,
      bedrooms: null,
      location: null,
      sublocality: null,
      city: null,
      images: [],
      video_url: null,
      moderation_hold_at: HELD_AT,
    });
    expect(isListingHidden(seen)).toBe(true);
  });
});

describe('[SAF-005] a read that decides whether a listing may be sent asks for the hold', () => {
  it.each([
    ['src/app/api/properties/[id]/document-requests/route.ts', 1],
    ['src/app/api/whatsapp/broadcast/route.ts', 1],
    ['src/lib/inventory/document-requests.ts', 1],
    ['src/lib/inventory/location-requests.ts', 2],
    ['src/lib/showcase/view-nudges.ts', 1],
    ['src/lib/whatsapp/share-feedback.ts', 1],
  ])('%s', (file, reads) => {
    const source = readFileSync(join(process.cwd(), file), 'utf8');
    expect(
      source.match(
        /from\('properties'\)\s*\.select\(\s*'[^']*moderation_hold_at/g
      )
    ).toHaveLength(reads);
  });
});
