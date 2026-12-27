import { describe, expect, it } from 'vitest';
import {
  curateForBuyer,
  hasBuyerBrief,
  isAlertWorthyMatch,
  matchReasons,
  mergeCuratedFeeds,
  MIN_BUYER_MATCH_SCORE,
} from './matches-ranking';
import type { Contact, Property } from '@/types';

function property(overrides: Partial<Property>): Property {
  return {
    id: Math.random().toString(36).slice(2),
    account_id: 'acc',
    user_id: null,
    title: 'Listing',
    price: 10_000_000,
    location: 'Bangalore',
    city: 'Bangalore',
    type: 'Flat/Apartment',
    status: 'Available',
    listing_type: 'Sale',
    ...overrides,
  } as Property;
}

function buyer(overrides: Partial<Contact>): Contact {
  return {
    id: 'c1',
    name: 'Ravi',
    phone: '9845012345',
    classification: 'Buyer',
    status: 'active',
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  } as Contact;
}

describe('curateForBuyer', () => {
  const contact = buyer({
    min_budget: 8_000_000,
    max_budget: 12_000_000,
    areas_of_interest: ['Whitefield'],
    property_interests: ['Flat/Apartment'],
  });

  it('surfaces a listing that fits the brief', () => {
    const fits = property({
      id: 'fits',
      sublocality: 'Whitefield',
      price: 9_500_000,
      bedrooms: 3,
    });
    const matches = curateForBuyer([fits], contact);
    expect(matches).toHaveLength(1);
    expect(matches[0].property.id).toBe('fits');
    expect(matches[0].score).toBeGreaterThanOrEqual(MIN_BUYER_MATCH_SCORE);
    expect(matches[0].reasons.length).toBeGreaterThan(0);
  });

  it('[PRP-094] keeps only matches that earn rent when asked, rent roll included', () => {
    const base = { sublocality: 'Whitefield', price: 9_500_000, bedrooms: 3 };
    const leased = property({ ...base, id: 'leased', rental_income: 30_000 });
    const rolled = property({
      ...base,
      id: 'rolled',
      floor_tenancies: [
        { floor: 'Ground', tenant_name: 'Acme Bank' },
      ] as Property['floor_tenancies'],
    });
    const vacant = property({ ...base, id: 'vacant' });
    const all = curateForBuyer([leased, rolled, vacant], contact);
    expect(all.map((m) => m.property.id).sort()).toEqual([
      'leased',
      'rolled',
      'vacant',
    ]);
    const earning = curateForBuyer([leased, rolled, vacant], contact, {
      rentalIncomeOnly: true,
    });
    expect(earning.map((m) => m.property.id).sort()).toEqual([
      'leased',
      'rolled',
    ]);
  });

  it('[PRP-094] never lets the rent filter reveal a teaser-gated listing', () => {
    const teaser = property({
      id: 'teaser',
      sublocality: 'Whitefield',
      price: 9_500_000,
      showcase_visibility: 'teaser',
      floor_tenancies: [
        { floor: 'Ground', tenant_name: 'Acme Bank' },
      ] as Property['floor_tenancies'],
    } as Partial<Property>);
    expect(curateForBuyer([teaser], contact)).toHaveLength(1);
    expect(
      curateForBuyer([teaser], contact, { rentalIncomeOnly: true })
    ).toHaveLength(0);
  });

  it('drops listings that score below the floor', () => {
    const wrong = property({
      id: 'wrong',
      type: 'Agricultural Land',
      location: 'Mysore',
      city: 'Mysore',
      sublocality: 'Nanjangud',
      price: 900_000_000,
    });
    expect(curateForBuyer([wrong], contact)).toHaveLength(0);
  });

  it('ranks by score, then by price ascending', () => {
    const pool = [
      property({ id: 'pricey', sublocality: 'Whitefield', price: 11_500_000 }),
      property({ id: 'cheaper', sublocality: 'Whitefield', price: 8_500_000 }),
    ];
    const ids = curateForBuyer(pool, contact).map((m) => m.property.id);
    expect(ids[0]).toBe('cheaper');
  });

  it('[INB-004] leads with the locality the buyer named, ordered by type fit, and keeps its other listings below the floor', () => {
    const named = buyer({
      areas_of_interest: ['Whitefield'],
      property_interests: ['Flat/Apartment'],
    });
    const whitefieldFlat = property({
      id: 'wf-flat',
      type: 'Flat/ Apartment',
      sublocality: 'Whitefeild',
      latitude: 12.9698,
      longitude: 77.75,
    });
    const whitefieldVilla = property({
      id: 'wf-villa',
      type: 'Villa',
      sublocality: 'Whitefeild',
      latitude: 12.9698,
      longitude: 77.75,
    });
    const nearbyFlat = property({
      id: 'mh-flat',
      type: 'Flat/ Apartment',
      sublocality: 'Marathahalli',
      latitude: 12.9591,
      longitude: 77.6974,
    });

    const matches = curateForBuyer(
      [nearbyFlat, whitefieldVilla, whitefieldFlat],
      named
    );
    expect(matches.map((m) => m.property.id)).toEqual([
      'wf-flat',
      'wf-villa',
      'mh-flat',
    ]);
    expect(matches[1].score).toBeLessThan(MIN_BUYER_MATCH_SCORE);
  });

  it('[RDR-003] puts a type-and-size brief in front of the buyer on every exact size fit, nothing else', () => {
    const plotBuyer = buyer({
      pref_property_types: ['Residential Plot'],
      pref_property_categories: ['residential', 'plot'],
      pref_land_area_min_sqft: 4000,
      pref_extracted_at: '2026-10-31T00:00:00Z',
    });
    const site = (id: string, land_area: number) =>
      property({
        id,
        type: 'Residential Plot',
        land_area,
        land_area_unit: 'sqft',
        price: 60_000_000,
      });
    const pool = [
      site('exact', 4000),
      site('bigger', 9545),
      site('near', 3750),
      site('small', 1200),
    ];

    const matches = curateForBuyer(pool, plotBuyer);
    expect(matches.map((m) => m.property.id).sort()).toEqual([
      'bigger',
      'exact',
    ]);
    expect(matches.every((m) => m.score >= MIN_BUYER_MATCH_SCORE)).toBe(true);
    expect(
      curateForBuyer(
        pool,
        buyer({ ...plotBuyer, pref_land_area_min_sqft: null })
      )
    ).toHaveLength(0);
  });

  it('honours the limit', () => {
    const pool = Array.from({ length: 6 }, (_, i) =>
      property({ id: `p${i}`, sublocality: 'Whitefield', price: 9_000_000 + i })
    );
    expect(curateForBuyer(pool, contact, { limit: 3 })).toHaveLength(3);
  });

  it('returns nothing for an empty pool rather than throwing', () => {
    expect(curateForBuyer([], contact)).toEqual([]);
  });
});

describe('mergeCuratedFeeds', () => {
  it('de-duplicates a listing carried by two agencies, keeping the better score', () => {
    const shared = property({ id: 'shared' });
    const merged = mergeCuratedFeeds(
      [
        [{ property: shared, score: 70, details: {} as never, reasons: [] }],
        [{ property: shared, score: 88, details: {} as never, reasons: [] }],
      ],
      10
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].score).toBe(88);
  });

  it('[INB-005] keeps the exact size fit ahead of a cheaper corner site from another agency', () => {
    const fit = (size_fit: 'exact' | 'larger') =>
      ({
        type: 'match',
        location: 'match',
        budget: 'match',
        bhk: 'unknown',
        roi: 'unknown',
        size: size_fit === 'exact' ? 'match' : 'partial',
        size_fit,
        named_area: 'match',
      }) as const;
    const merged = mergeCuratedFeeds(
      [
        [
          {
            property: property({ id: 'corner', price: 55_000_000 }),
            score: 100,
            details: fit('larger'),
            reasons: [],
          },
        ],
        [
          {
            property: property({ id: 'exact', price: 60_000_000 }),
            score: 100,
            details: fit('exact'),
            reasons: [],
          },
        ],
      ],
      10
    );
    expect(merged.map((m) => m.property.id)).toEqual(['exact', 'corner']);
  });

  it('orders the combined feed by score and caps it', () => {
    const merged = mergeCuratedFeeds(
      [
        [
          {
            property: property({ id: 'a' }),
            score: 65,
            details: {} as never,
            reasons: [],
          },
        ],
        [
          {
            property: property({ id: 'b' }),
            score: 90,
            details: {} as never,
            reasons: [],
          },
        ],
        [
          {
            property: property({ id: 'c' }),
            score: 80,
            details: {} as never,
            reasons: [],
          },
        ],
      ],
      2
    );
    expect(merged.map((m) => m.property.id)).toEqual(['b', 'c']);
  });
});

describe('matchReasons', () => {
  it('says why in the buyer’s terms, not the engine’s', () => {
    const reasons = matchReasons({
      type: 'match',
      location: 'partial',
      budget: 'match',
      bhk: 'match',
      roi: 'unknown',
    } as never);
    expect(reasons).toEqual([
      'Type you asked for',
      'Same city',
      'Within budget',
      'BHK fits',
    ]);
  });

  it('leads with the named project when the buyer asked for one', () => {
    const reasons = matchReasons({
      type: 'match',
      location: 'match',
      budget: 'match',
      bhk: 'unknown',
      roi: 'unknown',
      project: 'match',
    } as never);
    expect(reasons[0]).toBe('Project you asked for');
  });

  it('drops the locality line on a project match, which the engine never checked', () => {
    const reasons = matchReasons({
      type: 'match',
      location: 'match',
      budget: 'unknown',
      bhk: 'unknown',
      roi: 'unknown',
      project: 'match',
    } as never);
    expect(reasons).not.toContain('In your area');
  });
});

describe('hasBuyerBrief', () => {
  it('recognises any real preference signal', () => {
    expect(hasBuyerBrief(buyer({ max_budget: 12_000_000 }))).toBe(true);
    expect(hasBuyerBrief(buyer({ areas_of_interest: ['Whitefield'] }))).toBe(
      true
    );
    expect(hasBuyerBrief(buyer({ property_interests: ['Villa'] }))).toBe(true);
    expect(hasBuyerBrief(buyer({ min_roi: 6 }))).toBe(true);
    expect(hasBuyerBrief(buyer({ requires_tenanted: true }))).toBe(true);
    expect(hasBuyerBrief(buyer({ pref_requires_tenanted: true }))).toBe(true);
    expect(hasBuyerBrief(buyer({ requirements: 'corner plot' }))).toBe(true);
    expect(
      hasBuyerBrief(buyer({ projects_of_interest: ['Purva Westend'] }))
    ).toBe(true);
    expect(
      hasBuyerBrief(
        buyer({
          requirement_profiles: [
            {
              id: 'brief',
              title: 'Dabaspete warehouse land',
              raw_text: '2–3 acres near STRR',
              source: 'manual',
              active: true,
              property_types: ['Industrial Land'],
              property_categories: ['industrial'],
              bhk_min: null,
              bhk_max: null,
              budget_min: null,
              budget_max: null,
              land_area_min_sqft: 87_120,
              land_area_max_sqft: 130_680,
              areas: ['Dabaspete'],
              excluded_areas: [],
              projects: [],
              min_roi: null,
              listing_types: [],
              created_at: '2026-08-18T00:00:00Z',
              updated_at: '2026-08-18T00:00:00Z',
            },
          ],
        })
      )
    ).toBe(true);
  });

  it('rejects a contact with nothing on file, so nothing buyer-facing runs on noise', () => {
    expect(hasBuyerBrief(buyer({}))).toBe(false);
    expect(
      hasBuyerBrief(buyer({ requirements: '   ', areas_of_interest: [] }))
    ).toBe(false);
  });
});

describe('isAlertWorthyMatch', () => {
  const plotBuyer = buyer({
    pref_property_types: ['Residential Plot'],
    pref_property_categories: ['residential', 'plot'],
    pref_land_area_min_sqft: 10_000,
    pref_extracted_at: '2026-10-31T00:00:00Z',
  });
  const site = (overrides: Partial<Property>) =>
    property({
      id: 'site',
      type: 'Residential Plot',
      land_area: 58_000,
      land_area_unit: 'sqft',
      price: 185_600_000,
      sublocality: 'Rajankunte',
      location: 'Rajankunte',
      ...overrides,
    });

  it('[RDR-004] keeps a type-and-size match on the portal but never pushes it', () => {
    const [match] = curateForBuyer([site({})], plotBuyer);
    expect(match).toBeDefined();
    expect(isAlertWorthyMatch(match.details)).toBe(false);
  });

  it('[RDR-004] pushes once the listing is in the area the buyer named', () => {
    const [match] = curateForBuyer(
      [site({})],
      buyer({ ...plotBuyer, areas_of_interest: ['Rajankunte'] })
    );
    expect(match).toBeDefined();
    expect(isAlertWorthyMatch(match.details)).toBe(true);
  });

  it('[RDR-004] pushes to a buyer who said any area will do', () => {
    const [match] = curateForBuyer(
      [site({})],
      buyer({ ...plotBuyer, areas_of_interest: ['Huskur', 'Anywhere'] })
    );
    expect(match).toBeDefined();
    expect(match.details.location_waived).toBe(true);
    expect(isAlertWorthyMatch(match.details)).toBe(true);
  });

  it('[RDR-004] pushes to a buyer whose only area is Anywhere', () => {
    const [match] = curateForBuyer(
      [site({})],
      buyer({ ...plotBuyer, areas_of_interest: ['Anywhere'] })
    );
    expect(match).toBeDefined();
    expect(match.details.location_waived).toBe(true);
    expect(isAlertWorthyMatch(match.details)).toBe(true);
  });

  it('[RDR-004] pushes to a buyer who wrote that any location will do', () => {
    const [match] = curateForBuyer(
      [site({})],
      buyer({ ...plotBuyer, requirements: 'Plot, any location' })
    );
    expect(match).toBeDefined();
    expect(match.details.location_waived).toBe(true);
    expect(isAlertWorthyMatch(match.details)).toBe(true);
  });

  it('[RDR-004] pushes when the price sits inside a budget the buyer stated', () => {
    const [match] = curateForBuyer(
      [site({})],
      buyer({ ...plotBuyer, max_budget: 200_000_000 })
    );
    expect(match).toBeDefined();
    expect(match.details.budget).toBe('match');
    expect(isAlertWorthyMatch(match.details)).toBe(true);
  });
});
