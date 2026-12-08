import { describe, it, expect } from 'vitest';
import type { Property } from '@/types';
import {
  buildInquiryDetailsMessage,
  buildPropertyShareMessage,
  buildRevealTemplateFacts,
  buildShareTargets,
  formatShareAmount,
  greetingName,
  propertyShowcaseUrl,
  showcaseOriginForHost,
  showcaseBaseUrl,
} from './share-message-builder';

const baseProperty = {
  id: 'p1',
  title: '15000 sqft Residential Land in Koramangala',
  type: 'Residential Land/ Plot',
  listing_type: 'Sale',
  price: 450000000,
  location: 'Koramangala',
  sublocality: 'Koramangala',
  city: 'Bangalore',
  state: 'Karnataka',
  land_area: 15000,
  land_area_unit: 'sqft',
  facing_direction: 'East',
  road_width: 40,
  road_width_unit: 'ft',
  features: ['Corner plot', 'Clear title', 'BBMP A-khata'],
  nearby_highlights: ['Forum Mall 1km', 'Metro 2km'],
  google_map_link: 'https://maps.app.goo.gl/xyz',
  is_published: true,
  images: [],
} as unknown as Property;

const URL = 'https://www.convoreal.com/?property_id=p1&mode=view';

describe('formatShareAmount', () => {
  it('formats INR in Cr and Lakhs', () => {
    expect(formatShareAmount(450000000)).toBe('₹45 Cr');
    expect(formatShareAmount(2500000)).toBe('₹25 Lakhs');
  });

  it('returns empty for missing amounts', () => {
    expect(formatShareAmount(0)).toBe('');
    expect(formatShareAmount(null)).toBe('');
  });
});

describe('buildPropertyShareMessage', () => {
  it('quick level is a short teaser with title, price, link', () => {
    const msg = buildPropertyShareMessage({
      property: baseProperty,
      url: URL,
      audience: 'client',
      detail: 'quick',
      tone: 'professional',
    });
    expect(msg).toContain('*15000 sqft Residential Land in Koramangala*');
    expect(msg).toContain('₹45 Cr');
    expect(msg).toContain(URL);
    expect(msg).not.toContain('East facing');
  });

  it('complete level includes every filled field but withholds the map for a guarded type', () => {
    const msg = buildPropertyShareMessage({
      property: baseProperty,
      url: URL,
      audience: 'agent',
      detail: 'complete',
      tone: 'professional',
      agentName: 'Praneeth',
      agentPhone: '+919812345678',
    });
    expect(msg).toContain('co-broke');
    expect(msg).toContain('📍 Koramangala, Bangalore, Karnataka');
    expect(msg).toContain('💰 *₹45 Cr*');
    expect(msg).toContain('15000 sqft');
    expect(msg).toContain('East facing');
    expect(msg).toContain('40 ft road');
    expect(msg).toContain('Corner plot | Clear title | BBMP A-khata');
    expect(msg).toContain('🚩 Nearby: Forum Mall 1km | Metro 2km');
    expect(msg).not.toContain('🗺 Map:');
    expect(msg).toContain(URL);
    expect(msg).toContain('Regards, Praneeth');
    expect(msg).toContain('+919812345678');
  });

  it('complete level keeps the map link for un-guarded listings', () => {
    const apartment = {
      ...baseProperty,
      type: 'Flat/ Apartment',
    } as unknown as Property;
    const msg = buildPropertyShareMessage({
      property: apartment,
      url: URL,
      audience: 'agent',
      detail: 'complete',
      tone: 'professional',
    });
    expect(msg).toContain('🗺 Map: https://maps.app.goo.gl/xyz');
  });

  it('complete level keeps the map link when the guard is explicitly overridden off', () => {
    const unguardedPlot = {
      ...baseProperty,
      location_privacy: 'exact',
    } as unknown as Property;
    const msg = buildPropertyShareMessage({
      property: unguardedPlot,
      url: URL,
      audience: 'agent',
      detail: 'complete',
      tone: 'professional',
    });
    expect(msg).toContain('🗺 Map: https://maps.app.goo.gl/xyz');
  });

  it('rent listings show monthly rent with maintenance', () => {
    const rental = {
      ...baseProperty,
      listing_type: 'Rent',
      rent_per_month: 85000,
      maintenance: 5000,
      price: 0,
    } as unknown as Property;
    const msg = buildPropertyShareMessage({
      property: rental,
      url: URL,
      audience: 'client',
      detail: 'standard',
      tone: 'friendly',
    });
    expect(msg).toContain('₹85,000/mo + ₹5,000 maintenance');
    expect(msg).toContain('👋');
  });

  it('tones change the client intro', () => {
    const casual = buildPropertyShareMessage({
      property: baseProperty,
      url: URL,
      audience: 'client',
      detail: 'standard',
      tone: 'casual',
    });
    expect(casual).toContain('Hey!');
  });

  it('skips empty sections instead of printing blanks', () => {
    const bare = {
      id: 'p2',
      title: 'Bare listing',
      type: '',
      listing_type: 'Sale',
      price: 5000000,
      location: '',
      features: [],
      images: [],
      is_published: false,
    } as unknown as Property;
    const msg = buildPropertyShareMessage({
      property: bare,
      url: URL,
      audience: 'client',
      detail: 'complete',
      tone: 'professional',
    });
    expect(msg).not.toContain('📍');
    expect(msg).not.toContain('✨');
    expect(msg).not.toContain('🗺');
  });
});

describe('propertyShowcaseUrl', () => {
  it('appends property_id preserving existing query params', () => {
    expect(
      propertyShowcaseUrl('https://www.convoreal.com/', baseProperty)
    ).toBe('https://www.convoreal.com/?property_id=p1');
    expect(
      propertyShowcaseUrl('https://www.convoreal.com/?ref=acc1', baseProperty)
    ).toBe('https://www.convoreal.com/?ref=acc1&property_id=p1');
  });

  it('prefers the property code over the id', () => {
    const withCode = {
      ...baseProperty,
      property_code: 'PROP-1006',
    } as Property;
    expect(propertyShowcaseUrl('https://www.convoreal.com/', withCode)).toBe(
      'https://www.convoreal.com/?property_id=PROP-1006'
    );
  });
});

describe('showcaseOriginForHost', () => {
  it('keeps the current host when no subdomain is configured', () => {
    expect(showcaseOriginForHost('www.convoreal.com', 'https:', null)).toBe(
      'https://www.convoreal.com'
    );
  });

  it('swaps the host prefix for the configured subdomain', () => {
    expect(
      showcaseOriginForHost('www.convoreal.com', 'https:', 'aryavartaventures')
    ).toBe('https://aryavartaventures.convoreal.com');
    expect(
      showcaseOriginForHost(
        'other.convoreal.com',
        'https:',
        'aryavartaventures'
      )
    ).toBe('https://aryavartaventures.convoreal.com');
  });

  it('prefixes the subdomain on bare domains, localhost, and IPs', () => {
    expect(
      showcaseOriginForHost('convoreal.com', 'https:', 'aryavartaventures')
    ).toBe('https://aryavartaventures.convoreal.com');
    expect(
      showcaseOriginForHost('localhost:3000', 'http:', 'aryavartaventures')
    ).toBe('http://aryavartaventures.localhost:3000');
    expect(
      showcaseOriginForHost('127.0.0.1:3000', 'http:', 'aryavartaventures')
    ).toBe('http://aryavartaventures.127.0.0.1:3000');
  });
});

describe('link order — WhatsApp previews the FIRST url', () => {
  it('puts the showcase link above the map link on a complete share', () => {
    // baseProperty is a plot, so the location guard suppresses its map —
    // override it off, the way the existing map tests do.
    const unguarded = {
      ...baseProperty,
      location_privacy: 'exact',
    } as unknown as Property;
    const msg = buildPropertyShareMessage({
      property: unguarded,
      url: URL,
      audience: 'client',
      detail: 'complete',
      tone: 'professional',
    });
    expect(msg).toContain('🗺 Map: https://maps.app.goo.gl/xyz');
    expect(msg.indexOf(URL)).toBeLessThan(msg.indexOf('maps.app.goo.gl'));
  });

  it('puts the showcase link above the map link on the details reveal', () => {
    const msg = buildInquiryDetailsMessage({
      property: baseProperty,
      url: URL,
    });
    expect(msg.indexOf(URL)).toBeLessThan(msg.indexOf('maps.app.goo.gl'));
  });

  it('keeps the map off a location-guarded share entirely', () => {
    const msg = buildPropertyShareMessage({
      property: baseProperty,
      url: URL,
      audience: 'client',
      detail: 'complete',
      tone: 'professional',
    });
    expect(msg).not.toContain('maps.app.goo.gl');
  });
});

describe('buildInquiryDetailsMessage', () => {
  it('carries the complete details plus the showcase link', () => {
    const msg = buildInquiryDetailsMessage({
      property: baseProperty,
      url: URL,
    });
    expect(msg).toContain(
      'Here are the complete details for the property "15000 sqft Residential Land in Koramangala" you inquired about:'
    );
    expect(msg).toContain('💰 *₹45 Cr*');
    expect(msg).toContain('📍 Koramangala, Bangalore, Karnataka');
    expect(msg).toContain('✨ Corner plot | Clear title | BBMP A-khata');
    expect(msg).toContain(`📸 Photos & full details:\n${URL}`);
  });

  it('still reveals the map link for a guarded listing — this is the post-approval send', () => {
    const msg = buildInquiryDetailsMessage({
      property: baseProperty,
      url: URL,
    });
    expect(msg).toContain('🗺 Map: https://maps.app.goo.gl/xyz');
  });

  it('adds the exact address when it differs from the locality line', () => {
    const withAddress = {
      ...baseProperty,
      location: '80 Feet Road, Koramangala 4th Block',
    } as Property;
    const msg = buildInquiryDetailsMessage({ property: withAddress, url: URL });
    expect(msg).toContain(
      '📍 *Exact Address:* 80 Feet Road, Koramangala 4th Block'
    );
  });

  it('[INB-032] carries the status of an under-contract listing below its details', () => {
    const msg = buildInquiryDetailsMessage({
      property: { ...baseProperty, status: 'Under Contract' } as Property,
      url: URL,
    });
    expect(msg).toMatch(
      /Please note: this property is currently under contract with another buyer/
    );
    expect(msg.indexOf('Please note')).toBeGreaterThan(msg.indexOf(URL));
  });

  it('[INB-032] adds no note to an available listing', () => {
    const msg = buildInquiryDetailsMessage({
      property: { ...baseProperty, status: 'Available' } as Property,
      url: URL,
    });
    expect(msg).not.toContain('Please note');
  });

  it('omits the exact address line when it would duplicate the locality', () => {
    const bare = {
      id: 'p2',
      title: 'Plot',
      location: 'BTM Layout',
      price: 5000000,
    } as unknown as Property;
    const msg = buildInquiryDetailsMessage({ property: bare, url: URL });
    expect(msg).toContain('📍 BTM Layout');
    expect(msg).not.toContain('*Exact Address:*');
  });
});

describe('buildShareTargets', () => {
  it('encodes the message into each deep link', () => {
    const targets = buildShareTargets('Hello *world* & co', URL, 'My Property');
    expect(targets.whatsapp).toBe(
      `https://wa.me/?text=${encodeURIComponent('Hello *world* & co')}`
    );
    expect(targets.telegram).toContain(encodeURIComponent(URL));
    expect(targets.email).toContain('subject=My%20Property');
    expect(targets.sms.startsWith('sms:?&body=')).toBe(true);
  });
});

describe('greetingName', () => {
  it('drops a leading honorific and keeps the full name', () => {
    expect(greetingName('Mr Jitender Kothari')).toBe('Jitender Kothari');
    expect(greetingName('Smt Radha Rao')).toBe('Radha Rao');
  });

  it('[INB-051] keeps an earned title in front of the name', () => {
    expect(greetingName('Dr Subbaiha')).toBe('Dr Subbaiha');
    expect(greetingName('Dr. Anand Rao')).toBe('Dr. Anand Rao');
    expect(greetingName('Prof Meera Iyer')).toBe('Prof Meera Iyer');
  });

  it('keeps the full name when there is no honorific', () => {
    expect(greetingName('KP Anand')).toBe('KP Anand');
    expect(greetingName('Jitender Kothari')).toBe('Jitender Kothari');
    expect(greetingName('Anand')).toBe('Anand');
  });

  it('falls back to the honorific when that is all there is', () => {
    expect(greetingName('Mr')).toBe('Mr');
  });

  it('handles empty / missing names', () => {
    expect(greetingName('')).toBeNull();
    expect(greetingName(null)).toBeNull();
    expect(greetingName(undefined)).toBeNull();
  });
});

describe('showcaseBaseUrl', () => {
  it('uses the account subdomain when it has one, with no ref param', () => {
    expect(
      showcaseBaseUrl('https://www.convoreal.com', 'aryavarta', 'acc-1')
    ).toBe('https://aryavarta.convoreal.com/');
  });

  it('tags the bare site with ?ref= when there is no subdomain, so the catalog knows whose listings to show', () => {
    expect(showcaseBaseUrl('https://www.convoreal.com', null, 'acc-1')).toBe(
      'https://www.convoreal.com/?ref=acc-1'
    );
  });

  it('omits ref when there is no account either', () => {
    expect(showcaseBaseUrl('https://www.convoreal.com', null, null)).toBe(
      'https://www.convoreal.com/'
    );
  });

  it('keeps localhost intact rather than stripping a "subdomain" off it', () => {
    expect(showcaseBaseUrl('http://localhost:3000', 'aryavarta', 'acc-1')).toBe(
      'http://aryavarta.localhost:3000/'
    );
  });

  it('produces a base that propertyShowcaseUrl can extend without losing ref', () => {
    const base = showcaseBaseUrl('https://www.convoreal.com', null, 'acc-1');
    expect(
      propertyShowcaseUrl(base, { ...baseProperty, property_code: 'CR-12' })
    ).toBe('https://www.convoreal.com/?ref=acc-1&property_id=CR-12');
  });
});

describe('land area', () => {
  const commercial = {
    ...baseProperty,
    title: 'Commercial building in Indiranagar',
    type: 'Commercial Office Space',
    area_sqft: 5371,
    area_unit: 'Sq.Ft.',
    land_area: 2400,
    land_area_unit: 'sqft',
    facing_direction: null,
    road_width: null,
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
    expect(msg).not.toContain('sqft land');
  });
});

describe('floor number', () => {
  const flat = {
    ...baseProperty,
    title: '3 BHK in Koramangala',
    type: 'Flat/ Apartment',
    land_area: null,
    area_sqft: 1641,
    bedrooms: 3,
    floor_number: 4,
    total_floors: 31,
  } as unknown as Property;

  it('states the floor and building height on a complete share', () => {
    const msg = buildPropertyShareMessage({
      property: flat,
      url: URL,
      audience: 'client',
      detail: 'complete',
      tone: 'professional',
    });
    expect(msg).toContain('4th floor of 31 · East facing');
  });

  it('states the floor on the post-approval details and the reveal template', () => {
    expect(buildInquiryDetailsMessage({ property: flat, url: URL })).toContain(
      '4th floor of 31'
    );
    expect(buildRevealTemplateFacts({ property: flat }).specs).toContain(
      '4th floor of 31'
    );
  });

  it('leaves the floor out when none is recorded', () => {
    const msg = buildPropertyShareMessage({
      property: { ...flat, floor_number: null } as unknown as Property,
      url: URL,
      audience: 'client',
      detail: 'complete',
      tone: 'professional',
    });
    expect(msg).not.toContain('floor');
  });
});
