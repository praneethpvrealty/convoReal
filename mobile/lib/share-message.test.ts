import { describe, expect, it } from 'vitest';

import {
  buildInquiryDetailsMessage,
  buildPropertyShareMessage,
  buildRevealDetails,
  buildRevealTemplateFacts,
} from './share-message';
import type { Property } from './types';

const URL = 'https://acme.convoreal.com/?property_id=p1&v=c1';
const MAP = 'https://maps.app.goo.gl/xyz';

const property = {
  id: 'p1',
  title: '3 BHK in Koramangala',
  type: 'Flat/ Apartment',
  listing_type: 'Sale',
  price: 45000000,
  location: 'Koramangala',
  sublocality: 'Koramangala',
  city: 'Bangalore',
  google_map_link: MAP,
  features: [],
  images: [],
} as unknown as Property;

/** WhatsApp previews the FIRST url in a message, so a map line above
 *  the listing link meant the share arrived carrying a Google Maps
 *  card instead of the property. Web parity: share-message-builder. */
describe('link order', () => {
  it('puts the showcase link above the map link on a complete share', () => {
    const msg = buildPropertyShareMessage({
      property,
      url: URL,
      audience: 'client',
      detail: 'complete',
      tone: 'professional',
    });
    expect(msg).toContain(`🗺 Map: ${MAP}`);
    expect(msg.indexOf(URL)).toBeLessThan(msg.indexOf('maps.app.goo.gl'));
  });

  it('puts the showcase link above the map link on the details reveal', () => {
    const msg = buildInquiryDetailsMessage({ property, url: URL });
    expect(msg).toContain(`🗺 Map: ${MAP}`);
    expect(msg.indexOf(URL)).toBeLessThan(msg.indexOf('maps.app.goo.gl'));
  });

  it('leaves a listing with no map link unchanged', () => {
    const msg = buildPropertyShareMessage({
      property: { ...property, google_map_link: null } as unknown as Property,
      url: URL,
      audience: 'client',
      detail: 'complete',
      tone: 'professional',
    });
    expect(msg).not.toContain('🗺 Map:');
    expect(msg).toContain(URL);
  });
});

describe('land area', () => {
  const commercial = {
    ...property,
    type: 'Commercial Office Space',
    area_sqft: 5371,
    area_unit: 'Sq.Ft.',
    land_area: 2400,
    land_area_unit: 'sqft',
  } as unknown as Property;

  it('shows land area alongside built-up area on a complete share', () => {
    const msg = buildPropertyShareMessage({
      property: commercial,
      url: URL,
      audience: 'client',
      detail: 'complete',
      tone: 'professional',
    });
    expect(msg).toContain(
      '📐 Commercial Office Space · 5371 Sq.Ft. built-up · 2400 sqft land'
    );
  });

  it('shows land area on a standard share', () => {
    const msg = buildPropertyShareMessage({
      property: commercial,
      url: URL,
      audience: 'client',
      detail: 'standard',
      tone: 'professional',
    });
    expect(msg).toContain('5371 Sq.Ft. built-up | 2400 sqft land');
  });

  it('leaves built-up area unlabelled when there is no land area', () => {
    const msg = buildPropertyShareMessage({
      property: { ...commercial, land_area: null } as unknown as Property,
      url: URL,
      audience: 'client',
      detail: 'complete',
      tone: 'professional',
    });
    expect(msg).toContain('📐 Commercial Office Space · 5371 Sq.Ft.\n');
    expect(msg).not.toContain(' land');
  });
});

describe('floor number', () => {
  const flat = {
    ...property,
    floor_number: 0,
    total_floors: 12,
  } as unknown as Property;

  it('states the floor on a complete share and the details reveal', () => {
    const msg = buildPropertyShareMessage({
      property: flat,
      url: URL,
      audience: 'client',
      detail: 'complete',
      tone: 'professional',
    });
    expect(msg).toContain('Ground floor of 12');
    expect(buildInquiryDetailsMessage({ property: flat, url: URL })).toContain(
      'Ground floor of 12'
    );
  });
});

describe('[PRP-106] a share keeps a guarded listing at its locality', () => {
  const STREET = '12 Sample Cross, Testpur';
  const PIN = 'https://www.google.com/maps/search/?api=1&query=12.9001,77.5001';
  const details = ['quick', 'standard', 'complete'] as const;
  const audiences = ['client', 'agent'] as const;
  const tones = ['professional', 'casual', 'friendly'] as const;

  const listing = (over: Record<string, unknown>) =>
    ({
      ...property,
      title: 'Sample listing',
      location: STREET,
      sublocality: 'Testpur',
      city: 'Testville',
      google_map_link: PIN,
      ...over,
    }) as unknown as Property;

  const everyShare = (over: Record<string, unknown>) =>
    details.flatMap((detail) =>
      audiences.flatMap((audience) =>
        tones.map((tone) =>
          buildPropertyShareMessage({
            property: listing(over),
            url: URL,
            audience,
            detail,
            tone,
          })
        )
      )
    );

  const complete = (over: Record<string, unknown>) =>
    buildPropertyShareMessage({
      property: listing(over),
      url: URL,
      audience: 'client',
      detail: 'complete',
      tone: 'professional',
    });

  const guarded: Array<[string, Record<string, unknown>]> = [
    ['a villa by default', { type: 'Villa' }],
    [
      'a house by default',
      { type: 'Residential House', location_privacy: null },
    ],
    ['a plot by default', { type: 'Residential Plot' }],
    ['farm land by default', { type: 'Agricultural Land' }],
    ['a flat set to locality', { location_privacy: 'locality' }],
  ];

  it.each(guarded)('leaves out the map link and street of %s', (_, over) => {
    for (const message of everyShare(over)) {
      expect(message).not.toContain('🗺 Map:');
      expect(message).not.toContain(PIN);
      expect(message).not.toContain(STREET);
      expect(message).toContain(URL);
    }
    expect(complete(over)).toContain('Testpur, Testville');
  });

  it.each(guarded)(
    'never falls back to the street of %s with no locality saved',
    (_, over) => {
      const bare = { ...over, sublocality: null, city: null, state: null };
      for (const message of everyShare(bare))
        expect(message).not.toContain(STREET);
    }
  );

  it.each([
    ['a flat by default', {}],
    ['a villa set to exact', { type: 'Villa', location_privacy: 'exact' }],
    [
      'a plot set to exact',
      { type: 'Residential Plot', location_privacy: 'exact' },
    ],
  ])('still sends the map link of %s', (_, over) => {
    expect(complete(over)).toContain(`🗺 Map: ${PIN}`);
    expect(
      complete({ ...over, sublocality: null, city: null, state: null })
    ).toContain(STREET);
  });

  it('still gives an approved enquiry the address and map of a guarded listing', () => {
    for (const over of [
      { type: 'Villa' },
      { type: 'Villa', sublocality: null, city: null, state: null },
    ]) {
      const villa = listing(over);
      const message = buildInquiryDetailsMessage({ property: villa, url: URL });
      expect(message).toContain(`📍 *Exact Address:* ${STREET}`);
      expect(message).toContain(`🗺 Map: ${PIN}`);
      expect(buildRevealDetails({ property: villa })).toMatchObject({
        exactAddress: STREET,
        mapUrl: PIN,
      });
      expect(
        Object.values(buildRevealTemplateFacts({ property: villa })).join('\n')
      ).toContain(STREET);
    }
  });
});
