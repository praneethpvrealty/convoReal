import { describe, expect, it } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';
import {
  generateMatchEventForProperty,
  isRadarContactClassification,
  rankProperties,
  rankPropertiesForContact,
} from './engine';
import type { Contact, Property } from '@/types';

describe('isRadarContactClassification', () => {
  it.each(['Buyer', 'Owner & Buyer', 'Agent'])(
    'keeps %s eligible for Match Radar',
    (classification) => {
      expect(isRadarContactClassification(classification)).toBe(true);
    }
  );

  it.each(['Owner', 'Seller', 'Developer', 'Others', null])(
    'does not treat %s as a buyer requirement',
    (classification) => {
      expect(isRadarContactClassification(classification)).toBe(false);
    }
  );
});

describe('rankProperties enquiry budget gating', () => {
  const enquiredProperty: Property = {
    id: 'prop-1095',
    account_id: 'acc-1',
    title: 'Old residential house in 4200 sqft plot in Koramangala 1st block',
    price: 147_000_000,
    location: 'Koramangala 1st block',
    sublocality: 'Koramangala 1st block',
    city: 'Bangalore',
    type: 'Independent House/ Villa',
    status: 'Available',
    listing_type: 'Sale',
    is_published: true,
  } as unknown as Property;

  it('ranks enquired property at score 100 before contact has stated a budget', () => {
    const contact: Contact = {
      id: 'c-1',
      account_id: 'acc-1',
      name: 'Santhosh',
      last_inquired_property_id: 'prop-1095',
      classification: 'Buyer',
    } as unknown as Contact;

    const matches = rankProperties(contact, [enquiredProperty]);
    expect(matches.length).toBe(1);
    expect(matches[0].property.id).toBe('prop-1095');
    expect(matches[0].score).toBe(100);
  });

  it('excludes enquired property when contact states a budget that is a mismatch', () => {
    const contact: Contact = {
      id: 'c-1',
      account_id: 'acc-1',
      name: 'Santhosh',
      last_inquired_property_id: 'prop-1095',
      classification: 'Buyer',
      pref_budget_max: 20_000_000, // ₹2 Cr vs ₹14.7 Cr
      pref_property_types: ['Independent House/ Villa'],
      pref_areas: ['Koramangala'],
    } as unknown as Contact;

    const matches = rankProperties(contact, [enquiredProperty]);
    expect(matches.length).toBe(0);
  });

  it('ranks enquired property at score 100 when contact stated budget matches the price', () => {
    const contact: Contact = {
      id: 'c-1',
      account_id: 'acc-1',
      name: 'Santhosh',
      last_inquired_property_id: 'prop-1095',
      classification: 'Buyer',
      pref_budget_max: 150_000_000, // ₹15 Cr fits ₹14.7 Cr
      pref_property_types: ['Independent House/ Villa'],
      pref_areas: ['Koramangala 1st block'],
    } as unknown as Contact;

    const matches = rankProperties(contact, [enquiredProperty]);
    expect(matches.length).toBe(1);
    expect(matches[0].property.id).toBe('prop-1095');
    expect(matches[0].score).toBe(100);
  });
});

describe('[RDR-003] rankProperties type-and-size brief', () => {
  const plot = (id: string, land_area: number): Property =>
    ({
      id,
      account_id: 'acc-1',
      title: `${land_area} sqft residential plot`,
      price: 60_000_000,
      type: 'Residential Plot',
      land_area,
      land_area_unit: 'sqft',
      status: 'Available',
      listing_type: 'Sale',
      is_published: true,
    }) as unknown as Property;
  const inventory = [
    plot('exact', 4000),
    plot('bigger', 9545),
    plot('near', 3750),
    plot('small', 1200),
  ];

  it('reaches the Radar floor on every exact size fit with no area or budget stated', () => {
    const contact = {
      id: 'c-1',
      account_id: 'acc-1',
      name: 'Karthik',
      classification: 'Buyer',
      pref_property_types: ['Residential Plot'],
      pref_property_categories: ['residential', 'plot'],
      pref_land_area_min_sqft: 4000,
      pref_extracted_at: new Date().toISOString(),
    } as unknown as Contact;

    const matches = rankProperties(contact, inventory);
    expect(matches.map((m) => m.property.id).sort()).toEqual([
      'bigger',
      'exact',
    ]);
    expect(matches.every((m) => m.score >= 60)).toBe(true);
  });

  it('keeps a type-only brief below the floor', () => {
    const contact = {
      id: 'c-1',
      account_id: 'acc-1',
      name: 'Karthik',
      classification: 'Buyer',
      pref_property_types: ['Residential Plot'],
      pref_property_categories: ['residential', 'plot'],
      pref_extracted_at: new Date().toISOString(),
    } as unknown as Contact;

    expect(rankProperties(contact, inventory)).toHaveLength(0);
  });
});

describe('[CNV-002] rankPropertiesForContact strictArea', () => {
  const jpNagarPlot = {
    id: 'p-2nd',
    account_id: 'acc-1',
    title: 'Prime Commercial Site for Sale',
    type: 'Commercial Plot',
    listing_type: 'Sale',
    status: 'Available',
    is_published: true,
    sublocality: 'JP Nagar 2nd Phase',
    location: 'JP Nagar 2nd Phase, Bangalore',
    city: 'Bangalore',
    price: 96000000,
    latitude: 12.9119,
    longitude: 77.5951,
  };
  // Whitefield is about 18 km from JP Nagar: inside the ordinary 20 km
  // radius, outside the 5 km strict one.
  const contact = {
    id: 'c-1',
    account_id: 'acc-1',
    name: 'Shirish',
    classification: 'Buyer',
    property_interests: ['Commercial'],
    pref_areas: ['Whitefield'],
    strict_area_match: true,
    pref_listing_types: ['Sale'],
    pref_extracted_at: new Date().toISOString(),
  };
  const db = () =>
    ({
      ...memorySupabase({
        contacts: [{ ...contact }],
        properties: [{ ...jpNagarPlot }],
        listing_feedback: [],
        property_shares: [],
      }),
      rpc: async () => ({ data: [], error: null }),
    }) as never;

  it('honours a saved strict flag by default and when asked for strict', async () => {
    expect(await rankPropertiesForContact(db(), 'acc-1', 'c-1')).toHaveLength(
      0
    );
    expect(
      await rankPropertiesForContact(db(), 'acc-1', 'c-1', { strictArea: true })
    ).toHaveLength(0);
  });

  it('overrides a saved strict flag when the caller asks for the ordinary radius', async () => {
    const matches = await rankPropertiesForContact(db(), 'acc-1', 'c-1', {
      strictArea: false,
    });
    expect(matches.map((m) => m.property.id)).toEqual(['p-2nd']);
  });

  it('[CNV-013] ranks as if no area were named when asked for any location, leaving the areas on file', async () => {
    const client = db();
    const farAway = {
      ...contact,
      pref_areas: ['Mysore'],
      pref_property_types: ['Commercial Plot'],
      pref_budget_max: 100000000,
    };
    (client as unknown as { from: unknown }).from = memorySupabase({
      contacts: [farAway],
      properties: [{ ...jpNagarPlot }],
      listing_feedback: [],
      property_shares: [],
    }).from;

    expect(
      await rankPropertiesForContact(client, 'acc-1', 'c-1', {
        strictArea: false,
      })
    ).toHaveLength(0);
    const matches = await rankPropertiesForContact(client, 'acc-1', 'c-1', {
      anyLocation: true,
    });
    expect(matches.map((m) => m.property.id)).toEqual(['p-2nd']);
    expect(farAway.pref_areas).toEqual(['Mysore']);
  });

  it('[CNV-013] widens a profile-backed brief too, since the matcher reads areas off the profile', async () => {
    const profile = {
      id: 'rp-1',
      title: 'Mysore · Commercial Plot',
      raw_text: 'Commercial plot in Mysore up to 10 Cr',
      source: 'manual',
      active: true,
      property_types: ['Commercial Plot'],
      property_categories: [],
      bhk_min: null,
      bhk_max: null,
      budget_min: null,
      budget_max: 100000000,
      land_area_min_sqft: null,
      land_area_max_sqft: null,
      areas: ['Mysore'],
      excluded_areas: [],
      projects: [],
      min_roi: null,
      listing_types: ['Sale'],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const profiled = {
      ...contact,
      property_interests: [],
      pref_areas: [],
      strict_area_match: false,
      requirement_profiles: [profile],
    };
    const client = db();
    (client as unknown as { from: unknown }).from = memorySupabase({
      contacts: [profiled],
      properties: [{ ...jpNagarPlot }],
      listing_feedback: [],
      property_shares: [],
    }).from;

    expect(
      await rankPropertiesForContact(client, 'acc-1', 'c-1', {
        strictArea: false,
      })
    ).toHaveLength(0);
    const matches = await rankPropertiesForContact(client, 'acc-1', 'c-1', {
      anyLocation: true,
    });
    expect(matches.map((m) => m.property.id)).toEqual(['p-2nd']);
    expect(profile.areas).toEqual(['Mysore']);
  });
});

describe('[INB-073] rankPropertiesForContact on an already shared listing', () => {
  const account = 'acc-1';
  const plot = {
    id: 'p-duo',
    account_id: account,
    title: '1200 sqft east facing residential plot in Duo South County Layout',
    type: 'Residential Land/ Plot',
    listing_type: 'Sale',
    status: 'Available',
    is_published: true,
    sublocality: 'Electronic City',
    location: 'Duo South County Layout, Electronic City, Bengaluru',
    city: 'Bengaluru',
    price: 14900000,
    land_area: 1200,
    land_area_unit: 'Sq.Ft.',
    latitude: 12.869684,
    longitude: 77.6394282,
  };
  const buyer = {
    id: 'c-1',
    account_id: account,
    name: 'Sanjay',
    classification: 'Buyer',
    property_interests: ['Vacant plot'],
    pref_property_types: ['Vacant plot'],
    pref_areas: ['Electronic City', 'Hosa Road', 'Basapur', 'AECS Layout'],
    pref_budget_max: 14900000,
    pref_budget_anchor: 14900000,
    pref_listing_types: ['Sale'],
    last_inquired_property_id: 'p-duo',
  };
  const db = (rejected: boolean) =>
    ({
      ...memorySupabase({
        contacts: [{ ...buyer }],
        properties: [{ ...plot }],
        listing_feedback: rejected
          ? [
              {
                account_id: account,
                contact_id: 'c-1',
                property_id: 'p-duo',
                verdict: 'rejected',
              },
            ]
          : [],
        property_shares: [
          { account_id: account, contact_id: 'c-1', property_id: 'p-duo' },
        ],
      }),
      rpc: async () => ({ data: [], error: null }),
    }) as never;

  it('is empty for new listings yet still ranks the shared one as a fit', async () => {
    expect(
      await rankPropertiesForContact(db(false), account, 'c-1', {
        strictArea: true,
        excludeAlreadySent: true,
      })
    ).toHaveLength(0);
    const standing = await rankPropertiesForContact(db(false), account, 'c-1', {
      strictArea: true,
    });
    expect(standing.map((m) => m.property.id)).toEqual(['p-duo']);
    expect(standing[0].score).toBeGreaterThanOrEqual(60);
  });

  it('never brings back a shared listing the lead rejected', async () => {
    expect(
      await rankPropertiesForContact(db(true), account, 'c-1', {
        strictArea: true,
      })
    ).toHaveLength(0);
  });
});

describe('[RDR-002] generateMatchEventForProperty', () => {
  const plot = {
    id: 'p-2nd',
    account_id: 'acc-1',
    title: 'Prime Commercial Site for Sale',
    type: 'Commercial Plot',
    listing_type: 'Sale',
    status: 'Available',
    is_published: true,
    sublocality: 'JP Nagar 2nd Phase',
    location: 'JP Nagar 2nd Phase, Bangalore',
    city: 'Bangalore',
    price: 96000000,
    latitude: 12.9119,
    longitude: 77.5951,
  };
  const buyer = {
    id: 'c-1',
    account_id: 'acc-1',
    name: 'Shirish',
    status: 'active',
    classification: 'Buyer',
    property_interests: ['Commercial'],
    pref_areas: ['JP Nagar 2nd Phase'],
    pref_listing_types: ['Sale'],
    pref_budget_max: 100000000,
    pref_extracted_at: new Date().toISOString(),
  };
  const db = (property: Record<string, unknown>) => {
    const tables = {
      contacts: [{ ...buyer, is_merged: false }],
      properties: [property],
      listing_feedback: [],
      property_shares: [],
      match_events: [] as Record<string, unknown>[],
      contact_parties: [],
      contact_party_members: [],
    };
    return {
      client: {
        ...memorySupabase(tables),
        rpc: async () => ({ data: [], error: null }),
      } as never,
      tables,
    };
  };

  it('records an event for a live listing', async () => {
    const { client, tables } = db({ ...plot });
    await generateMatchEventForProperty(client, 'acc-1', 'p-2nd');
    expect(tables.match_events).toHaveLength(1);
  });

  it('[PRP-107] records nothing for a buyer merged into another contact', async () => {
    const { client, tables } = db({ ...plot });
    tables.contacts[0].is_merged = true;
    await generateMatchEventForProperty(client, 'acc-1', 'p-2nd');
    expect(tables.match_events).toHaveLength(0);
  });

  it.each([
    ['under contract', { status: 'Under Contract' }],
    ['sold', { status: 'Sold' }],
    ['off the market', { status: 'Off Market' }],
    ['unpublished', { is_published: false }],
  ])('records no event for a listing that is %s', async (_label, patch) => {
    const { client, tables } = db({ ...plot, ...patch });
    await generateMatchEventForProperty(client, 'acc-1', 'p-2nd');
    expect(tables.match_events).toEqual([]);
  });
});
