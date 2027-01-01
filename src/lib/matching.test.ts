import { describe, expect, it } from 'vitest';
import {
  compareForBuyer,
  getMatchingContacts,
  isCurrentlyTenanted,
  MATCH_FEED_FLOOR,
  unitFit,
} from './matching';
import { rankProperties } from './radar/engine';
import type { Contact, Property } from '@/types';

// Helper to construct a base contact
const createTestContact = (overrides: Partial<Contact>): Contact => {
  return {
    id: 'c-1',
    user_id: 'u-1',
    phone: '+919876543210',
    name: 'Test Contact',
    classification: 'Buyer',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
};

// Helper to construct a base property
const createTestProperty = (overrides: Partial<Property>): Property => {
  return {
    id: 'p-1',
    account_id: 'a-1',
    user_id: 'u-1',
    title: 'Test Property',
    price: 10000000, // 1 Crore
    location: 'HSR Layout, Bangalore',
    type: 'Commercial Office',
    status: 'Available',
    is_published: true,
    features: [],
    images: [],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
};

describe('getMatchingContacts', () => {
  describe('Property type gate (subtype-level)', () => {
    it('matches when the contact prefers the exact subtype group', () => {
      const contact = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        pref_extracted_at: new Date().toISOString(),
      });
      const apartment = createTestProperty({ type: 'Flat/ Apartment' });
      const results = getMatchingContacts(apartment, [contact]);
      expect(results.length).toBe(1);
      expect(results[0].details.type).toBe('match');
    });

    it('excludes an apartment seeker from an independent house even though both are residential', () => {
      const contact = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        pref_extracted_at: new Date().toISOString(),
      });
      const house = createTestProperty({ type: 'Residential House' });
      expect(getMatchingContacts(house, [contact]).length).toBe(0);
    });

    it('excludes a residential buyer from commercial and industrial properties', () => {
      const contact = createTestContact({
        pref_property_categories: ['residential'],
        pref_extracted_at: new Date().toISOString(),
      });
      const commercial = createTestProperty({
        type: 'Commercial Office Space',
      });
      const industrial = createTestProperty({ type: 'Industrial Shed' });
      const apartment = createTestProperty({ type: 'Flat/ Apartment' });

      expect(getMatchingContacts(commercial, [contact]).length).toBe(0);
      expect(getMatchingContacts(industrial, [contact]).length).toBe(0);
      expect(getMatchingContacts(apartment, [contact]).length).toBe(1);
    });

    it('allows a category-level preference to match any subtype in that category', () => {
      const contact = createTestContact({
        pref_property_categories: ['commercial'],
        pref_extracted_at: new Date().toISOString(),
      });
      const office = createTestProperty({ type: 'Commercial Office Space' });
      const shop = createTestProperty({ type: 'Commercial Shop' });

      expect(getMatchingContacts(office, [contact]).length).toBe(1);
      expect(getMatchingContacts(shop, [contact]).length).toBe(1);
    });

    it('infers type preferences from free text when no extraction has run (e.g. "luxury apartment")', () => {
      const contact = createTestContact({
        property_interests: [],
        requirements: 'need a luxury apartment in South Bangalore',
      });

      const luxuryApt = createTestProperty({
        type: 'Apartment',
        title: 'Luxury Penthouse',
      });
      const commercialOffice = createTestProperty({
        type: 'Commercial Office',
        title: 'Office Space',
      });

      expect(getMatchingContacts(luxuryApt, [contact]).length).toBe(1);
      expect(getMatchingContacts(commercialOffice, [contact]).length).toBe(0);
    });

    it('respects negated category constraints in text (e.g. "no commercial")', () => {
      const contact = createTestContact({
        property_interests: ['Vacant plot'],
        requirements: 'looking for vacant plots, but no commercial please',
      });

      const commercialProp = createTestProperty({
        type: 'Commercial Land',
        title: 'Commercial Plot',
      });
      const residentialProp = createTestProperty({
        type: 'Residential Land',
        title: 'Residential Plot',
      });

      expect(getMatchingContacts(commercialProp, [contact]).length).toBe(0);
      expect(getMatchingContacts(residentialProp, [contact]).length).toBe(1);
    });
  });

  describe('Residential land and houses', () => {
    const horamavuHouseSeeker = createTestContact({
      property_interests: ['Residential House'],
      pref_property_types: ['Residential House'],
      pref_areas: ['Horamavu'],
      pref_listing_types: ['Sale'],
      pref_budget_max: 147_000_000,
      requirements: 'Preferred location: Horamavu',
      pref_extracted_at: new Date().toISOString(),
    });
    const ombrPlot = createTestProperty({
      type: 'Residential Land/ Plot',
      listing_type: 'Sale',
      location: 'OMBR layout',
      sublocality: 'Banaswadi',
      city: 'Bengaluru',
      price: 70_000_000,
      land_area: 2500,
      land_area_unit: 'Sq.Ft.',
      latitude: 13.0125682,
      longitude: 77.6611328,
    });

    it('[INB-031] offers a nearby residential plot to a house seeker as a partial type fit', () => {
      const [match] = getMatchingContacts(ombrPlot, [horamavuHouseSeeker]);
      expect(match?.contact).toBe(horamavuHouseSeeker);
      expect(match?.details.type).toBe('partial');
    });

    it('[INB-031] offers a house to a plot seeker, but not a farm house', () => {
      const plotSeeker = createTestContact({
        property_interests: ['Vacant plot'],
      });
      const house = createTestProperty({ type: 'Residential House' });
      const villa = createTestProperty({ type: 'Villa' });
      const farmHouse = createTestProperty({ type: 'Farm House' });

      expect(getMatchingContacts(house, [plotSeeker])[0]?.details.type).toBe(
        'partial'
      );
      expect(getMatchingContacts(villa, [plotSeeker])[0]?.details.type).toBe(
        'partial'
      );
      expect(getMatchingContacts(farmHouse, [plotSeeker])).toHaveLength(0);
    });

    it('[INB-031] never crosses a sector', () => {
      const houseSeeker = createTestContact({
        pref_property_types: ['Residential House'],
        pref_extracted_at: new Date().toISOString(),
      });
      const commercialPlotSeeker = createTestContact({
        pref_property_types: ['Commercial Plot'],
        pref_property_categories: ['plot', 'commercial'],
        pref_extracted_at: new Date().toISOString(),
      });
      const residentialPlotSeeker = createTestContact({
        pref_property_types: ['Residential Plot'],
        pref_extracted_at: new Date().toISOString(),
      });

      for (const type of [
        'Commercial Plot',
        'Commercial Building',
        'Industrial Land',
        'Agricultural Land',
      ]) {
        const listing = createTestProperty({ type });
        expect(getMatchingContacts(listing, [houseSeeker])).toHaveLength(0);
        if (!type.startsWith('Commercial')) {
          expect(
            getMatchingContacts(listing, [residentialPlotSeeker])
          ).toHaveLength(0);
        }
      }
      expect(
        getMatchingContacts(createTestProperty({ type: 'Residential House' }), [
          commercialPlotSeeker,
        ])
      ).toHaveLength(0);
      expect(
        getMatchingContacts(createTestProperty({ type: 'Commercial Plot' }), [
          residentialPlotSeeker,
        ])
      ).toHaveLength(0);
    });

    it('[INB-031] keeps apartments out and respects a seeker who rules the type out', () => {
      const apartmentSeeker = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        pref_extracted_at: new Date().toISOString(),
      });
      const noPlots = createTestContact({
        pref_property_types: ['Residential House'],
        requirements: 'independent house only, no plots',
        pref_extracted_at: new Date().toISOString(),
      });
      const noHouse = createTestContact({
        pref_property_types: ['Residential Plot'],
        requirements: 'vacant site, no house',
        pref_extracted_at: new Date().toISOString(),
      });
      const plot = createTestProperty({ type: 'Residential Land/ Plot' });
      const house = createTestProperty({ type: 'Residential House' });

      expect(getMatchingContacts(plot, [apartmentSeeker])).toHaveLength(0);
      expect(getMatchingContacts(plot, [noPlots])).toHaveLength(0);
      expect(getMatchingContacts(house, [noHouse])).toHaveLength(0);
    });

    it('[INB-031] reads the seeker ruling the type out in other words', () => {
      const noSites = createTestContact({
        pref_property_types: ['Residential House'],
        requirements: 'ready house, no sites or vacant land',
        pref_extracted_at: new Date().toISOString(),
      });
      const noBuilt = createTestContact({
        property_interests: ['Vacant plot'],
        requirements: 'want to build my own, no villa',
      });
      expect(
        getMatchingContacts(
          createTestProperty({ type: 'Residential Land/ Plot' }),
          [noSites]
        )
      ).toHaveLength(0);
      expect(
        getMatchingContacts(createTestProperty({ type: 'Villa' }), [noBuilt])
      ).toHaveLength(0);
    });

    it('[INB-031] keeps a farm house out however its type is spelt', () => {
      const plotSeeker = createTestContact({
        property_interests: ['Vacant plot'],
      });
      const farmhouse = createTestProperty({
        type: 'Independent house',
        title: 'Farmhouse with mango orchard',
      });
      expect(getMatchingContacts(farmhouse, [plotSeeker])).toHaveLength(0);
    });

    it('[INB-031] does not offer a plot to someone renting a house', () => {
      const tenant = createTestContact({
        pref_property_types: ['Residential House'],
        pref_listing_types: ['Rent'],
        pref_extracted_at: new Date().toISOString(),
      });
      const leasedPlot = createTestProperty({
        type: 'Residential Land/ Plot',
        listing_type: 'Rent',
        rent_per_month: 50000,
      });
      const rentedHouse = createTestProperty({
        type: 'Residential House',
        listing_type: 'Rent',
        rent_per_month: 50000,
      });
      expect(getMatchingContacts(leasedPlot, [tenant])).toHaveLength(0);
      expect(getMatchingContacts(rentedHouse, [tenant])).toHaveLength(1);
    });

    it('[INB-031] ranks the exact type above the swapped one', () => {
      const houseSeeker = createTestContact({
        pref_property_types: ['Residential House'],
        pref_extracted_at: new Date().toISOString(),
      });
      const [plot] = getMatchingContacts(
        createTestProperty({ type: 'Residential Land/ Plot' }),
        [houseSeeker]
      );
      const [house] = getMatchingContacts(
        createTestProperty({ type: 'Residential House' }),
        [houseSeeker]
      );
      expect(compareForBuyer(house, plot)).toBeLessThan(0);
      expect(house.score).toBeGreaterThan(plot.score);
    });
  });

  describe('Listing intent gate (Sale / Rent / JV/JD / Built to Suit)', () => {
    it('never surfaces a JV/JD property for a contact with no stated JV intent', () => {
      const contact = createTestContact({
        pref_property_categories: ['residential'],
        pref_extracted_at: new Date().toISOString(),
      });
      const jvLand = createTestProperty({
        type: 'Residential Land/ Plot',
        listing_type: 'JV/JD',
      });
      expect(getMatchingContacts(jvLand, [contact]).length).toBe(0);
    });

    it('never surfaces a Built to Suit property for a contact with no stated BTS intent', () => {
      const contact = createTestContact({
        pref_property_categories: ['commercial'],
        pref_extracted_at: new Date().toISOString(),
      });
      const btsShed = createTestProperty({
        type: 'Industrial Shed',
        listing_type: 'Built to Suit',
      });
      expect(getMatchingContacts(btsShed, [contact]).length).toBe(0);
    });

    it('matches a JV/JD property for a contact with explicit JV/JD intent', () => {
      const contact = createTestContact({
        pref_property_categories: ['residential'],
        pref_listing_types: ['JV/JD'],
        pref_extracted_at: new Date().toISOString(),
      });
      const jvLand = createTestProperty({
        type: 'Residential Land/ Plot',
        listing_type: 'JV/JD',
      });
      const results = getMatchingContacts(jvLand, [contact]);
      expect(results.length).toBe(1);
    });

    it('infers JV intent from free text ("joint development") when no extraction has run', () => {
      const contact = createTestContact({
        requirements: 'landowner looking for joint development partners',
      });
      const jvLand = createTestProperty({
        type: 'Residential Land/ Plot',
        listing_type: 'JV/JD',
      });
      expect(getMatchingContacts(jvLand, [contact]).length).toBe(1);
    });

    it('excludes a Sale property for a contact whose stated intent is Rent only', () => {
      const contact = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        pref_listing_types: ['Rent'],
        pref_extracted_at: new Date().toISOString(),
      });
      const saleFlat = createTestProperty({
        type: 'Flat/ Apartment',
        listing_type: 'Sale',
      });
      expect(getMatchingContacts(saleFlat, [contact]).length).toBe(0);
    });

    it('does not gate Sale/Rent when the contact has no stated listing intent (backward compatible)', () => {
      const contact = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        pref_extracted_at: new Date().toISOString(),
      });
      const saleFlat = createTestProperty({
        type: 'Flat/ Apartment',
        listing_type: 'Sale',
      });
      const rentFlat = createTestProperty({
        type: 'Flat/ Apartment',
        listing_type: 'Rent',
      });
      expect(getMatchingContacts(saleFlat, [contact]).length).toBe(1);
      expect(getMatchingContacts(rentFlat, [contact]).length).toBe(1);
    });

    it('excludes a Rent property for a contact who has only enquired about Sale listings', () => {
      const contact = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        pref_extracted_at: new Date().toISOString(),
        inquired_listing_types: ['Sale'],
      });
      const rentFlat = createTestProperty({
        type: 'Flat/ Apartment',
        listing_type: 'Rent',
      });
      const saleFlat = createTestProperty({
        type: 'Flat/ Apartment',
        listing_type: 'Sale',
      });
      expect(getMatchingContacts(rentFlat, [contact]).length).toBe(0);
      expect(getMatchingContacts(saleFlat, [contact]).length).toBe(1);
    });

    it('keeps both intents open for a contact who has enquired about Sale and Rent', () => {
      const contact = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        pref_extracted_at: new Date().toISOString(),
        inquired_listing_types: ['Sale', 'Rent'],
      });
      expect(
        getMatchingContacts(
          createTestProperty({ type: 'Flat/ Apartment', listing_type: 'Rent' }),
          [contact]
        ).length
      ).toBe(1);
      expect(
        getMatchingContacts(
          createTestProperty({ type: 'Flat/ Apartment', listing_type: 'Sale' }),
          [contact]
        ).length
      ).toBe(1);
    });

    it('lets stated intent override enquiry history', () => {
      const contact = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        pref_listing_types: ['Rent'],
        pref_extracted_at: new Date().toISOString(),
        inquired_listing_types: ['Sale'],
      });
      expect(
        getMatchingContacts(
          createTestProperty({ type: 'Flat/ Apartment', listing_type: 'Rent' }),
          [contact]
        ).length
      ).toBe(1);
    });

    it('never derives a niche intent from enquiry history', () => {
      const contact = createTestContact({
        pref_property_types: ['Commercial Office Space'],
        pref_extracted_at: new Date().toISOString(),
        inquired_listing_types: ['JV/JD', 'Sale'],
      });
      const jvOffice = createTestProperty({
        type: 'Commercial Office Space',
        listing_type: 'JV/JD',
      });
      const saleOffice = createTestProperty({
        type: 'Commercial Office Space',
        listing_type: 'Sale',
      });
      expect(getMatchingContacts(jvOffice, [contact]).length).toBe(0);
      expect(getMatchingContacts(saleOffice, [contact]).length).toBe(1);
    });

    it('does not impose a sale-scale floor on rent for an Either lead', () => {
      // The ladder asks a "show me both" lead for a SALE budget, so
      // halving it into a monthly-rent floor would exclude every
      // rental and turn Either into sale-only.
      const contact = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        pref_listing_types: ['Sale', 'Rent'],
        pref_budget_max: 10_000_000,
        pref_extracted_at: new Date().toISOString(),
      });
      const rentFlat = createTestProperty({
        type: 'Flat/ Apartment',
        listing_type: 'Rent',
        rent_per_month: 45_000,
      });
      expect(getMatchingContacts(rentFlat, [contact]).length).toBe(1);
    });

    it('keeps the implied floor for a rent-only lead, whose budget is monthly', () => {
      const contact = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        pref_listing_types: ['Rent'],
        pref_budget_max: 100_000,
        pref_extracted_at: new Date().toISOString(),
      });
      const cheapRental = createTestProperty({
        type: 'Flat/ Apartment',
        listing_type: 'Rent',
        rent_per_month: 20_000,
      });
      expect(getMatchingContacts(cheapRental, [contact]).length).toBe(0);
    });

    it('matches Rent budget against rent_per_month rather than price', () => {
      const contact = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        pref_listing_types: ['Rent'],
        pref_budget_max: 50000,
        pref_extracted_at: new Date().toISOString(),
      });
      const rentFlat = createTestProperty({
        type: 'Flat/ Apartment',
        listing_type: 'Rent',
        price: 10000000, // mirrors rent_per_month by convention, ignored here
        rent_per_month: 45000,
      });
      const results = getMatchingContacts(rentFlat, [contact]);
      expect(results.length).toBe(1);
      expect(results[0].details.budget).toBe('match');
    });
  });

  describe('Location refinement', () => {
    it('[INB-003] matches broad Bengaluru zones while keeping other zones excluded', () => {
      const southBuyer = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        pref_areas: ['South Bangalore'],
        pref_extracted_at: new Date().toISOString(),
        strict_area_match: true,
      });
      const southProperty = createTestProperty({
        type: 'Flat/ Apartment',
        location: 'JP Nagar, Bengaluru',
        sublocality: 'JP Nagar',
      });
      const eastProperty = createTestProperty({
        type: 'Flat/ Apartment',
        location: 'Whitefield, Bengaluru',
        sublocality: 'Whitefield',
      });

      const [match] = getMatchingContacts(southProperty, [southBuyer]);
      expect(match?.details.location).toBe('match');
      expect(getMatchingContacts(eastProperty, [southBuyer])).toHaveLength(0);
    });

    it('[INB-003] does not read HAL into a -halli locality of another zone', () => {
      const eastBuyer = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        pref_areas: ['East Bengaluru'],
        pref_extracted_at: new Date().toISOString(),
        strict_area_match: true,
      });
      const halProperty = createTestProperty({
        type: 'Flat/ Apartment',
        location: 'HAL 2nd Stage, Bengaluru',
        sublocality: 'HAL 2nd Stage',
      });
      const halliProperty = createTestProperty({
        type: 'Flat/ Apartment',
        location: 'Bommanahalli, Bengaluru',
        sublocality: 'Bommanahalli',
      });

      const [match] = getMatchingContacts(halProperty, [eastBuyer]);
      expect(match?.details.location).toBe('match');
      expect(getMatchingContacts(halliProperty, [eastBuyer])).toHaveLength(0);
    });

    it('[INB-003] does not read a HAL listing into a buyer who wrote about a -halli locality', () => {
      const halProperty = createTestProperty({
        type: 'Flat/ Apartment',
        location: 'HAL',
        sublocality: 'HAL',
      });
      const wrote = (requirements: string) =>
        getMatchingContacts(halProperty, [
          createTestContact({
            pref_property_types: ['Flat/ Apartment'],
            requirements,
          }),
        ])[0]?.details.location;

      expect(wrote('Flat in HAL, ready to move')).toBe('match');
      expect(wrote('Flat in Bommanahalli, ready to move')).toBe('unknown');
      expect(wrote('Flat anywhere but not Halasuru')).toBe('unknown');
      expect(wrote('Flat in HAL or Whitefield, not Halasuru')).toBe('match');
      expect(wrote('Flat anywhere but not HAL')).toBeUndefined();
    });

    it('recognizes a zone stated only in an unextracted requirement', () => {
      const southBuyer = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        requirements: 'Apartment in South Bangalore',
      });
      const property = createTestProperty({
        type: 'Flat/ Apartment',
        location: 'HSR Layout, Bengaluru',
        sublocality: 'HSR Layout',
      });

      const [match] = getMatchingContacts(property, [southBuyer]);
      expect(match?.details.location).toBe('match');
    });

    it('does not use a negated free-text zone', () => {
      const buyer = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        requirements: 'East Bengaluru, not South Bangalore',
      });
      const property = createTestProperty({
        type: 'Flat/ Apartment',
        location: 'JP Nagar, Bengaluru',
        sublocality: 'JP Nagar',
      });

      expect(getMatchingContacts(property, [buyer])).toHaveLength(0);
    });

    it('recognizes directional subzones independently', () => {
      const northEastBuyer = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        pref_areas: ['North-East Bengaluru'],
        pref_extracted_at: new Date().toISOString(),
        strict_area_match: true,
      });
      const property = createTestProperty({
        type: 'Flat/ Apartment',
        location: 'Hennur, Bengaluru',
        sublocality: 'Hennur',
      });

      const [match] = getMatchingContacts(property, [northEastBuyer]);
      expect(match?.details.location).toBe('match');
    });

    it('matches inventory through real-estate business districts', () => {
      const cbdBuyer = createTestContact({
        pref_property_types: ['Commercial Office Space'],
        pref_areas: ['CBD'],
        pref_extracted_at: new Date().toISOString(),
        strict_area_match: true,
      });
      const property = createTestProperty({
        type: 'Commercial Office Space',
        location: 'Lavelle Road, Bengaluru',
        sublocality: 'Lavelle Road',
      });

      const [match] = getMatchingContacts(property, [cbdBuyer]);
      expect(match?.details.location).toBe('match');
    });

    it('does not apply a Bengaluru CBD preference to another city', () => {
      const cbdBuyer = createTestContact({
        pref_property_types: ['Commercial Office Space'],
        pref_areas: ['CBD'],
        pref_extracted_at: new Date().toISOString(),
        strict_area_match: true,
      });
      const property = createTestProperty({
        type: 'Commercial Office Space',
        city: 'Chennai',
        location: 'MG Road, Chennai',
        sublocality: 'MG Road',
      });

      expect(getMatchingContacts(property, [cbdBuyer])).toHaveLength(0);
    });

    it('matches an area of interest against an internal property tag', () => {
      const contact = createTestContact({
        pref_property_types: ['Commercial Building'],
        areas_of_interest: ['Lotus'],
        pref_extracted_at: new Date().toISOString(),
        strict_area_match: true,
      });
      const property = createTestProperty({
        type: 'Commercial Building',
        location: 'Koramangala, Bangalore',
        sublocality: 'Koramangala',
        tags: ['LOTUS'],
      });

      const results = getMatchingContacts(property, [contact]);
      expect(results).toHaveLength(1);
      expect(results[0].details.location).toBe('match');
    });

    it('matches a property tag mentioned in requirements text', () => {
      const contact = createTestContact({
        pref_property_types: ['Commercial Building'],
        requirements: 'Looking for the Lotus opportunity',
      });
      const property = createTestProperty({
        type: 'Commercial Building',
        location: 'Koramangala, Bangalore',
        tags: ['LOTUS'],
      });

      const results = getMatchingContacts(property, [contact]);
      expect(results).toHaveLength(1);
      expect(results[0].details.location).toBe('match');
    });

    it('excludes contacts whose stated areas do not cover the property', () => {
      const contact = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        areas_of_interest: ['Indiranagar'],
        pref_extracted_at: new Date().toISOString(),
        strict_area_match: true,
      });
      const property = createTestProperty({
        type: 'Flat/ Apartment',
        location: 'Whitefield, Bangalore',
        sublocality: 'Whitefield',
      });
      expect(getMatchingContacts(property, [contact]).length).toBe(0);
    });

    it('ranks a location match above a contact with no stated areas', () => {
      const withArea = createTestContact({
        id: 'c-area',
        pref_property_types: ['Flat/ Apartment'],
        areas_of_interest: ['HSR Layout'],
        pref_extracted_at: new Date().toISOString(),
      });
      const noArea = createTestContact({
        id: 'c-noarea',
        pref_property_types: ['Flat/ Apartment'],
        pref_extracted_at: new Date().toISOString(),
      });
      const property = createTestProperty({
        type: 'Flat/ Apartment',
        sublocality: 'HSR Layout',
      });

      const results = getMatchingContacts(property, [withArea, noArea]);
      expect(results.length).toBe(2);
      expect(results[0].contact.id).toBe('c-area');
      expect(results[0].score).toBeGreaterThan(results[1].score);
    });

    it('respects negated location constraints in text (e.g. "not Jayanagar")', () => {
      const contact = createTestContact({
        areas_of_interest: ['Jayanagar', 'HSR Layout'],
        requirements:
          'Interested in Jayanagar or HSR, but not Jayanagar due to high price',
      });

      const jayanagarProp = createTestProperty({ sublocality: 'Jayanagar' });
      const hsrProp = createTestProperty({ sublocality: 'HSR Layout' });

      expect(getMatchingContacts(jayanagarProp, [contact]).length).toBe(0);
      expect(getMatchingContacts(hsrProp, [contact]).length).toBe(1);
    });

    it('does not carry a generic no-preference answer into the next locality line', () => {
      const contact = createTestContact({
        pref_property_types: ['Residential Land/ Plot'],
        pref_areas: ['HSR Layout'],
        pref_extracted_at: new Date().toISOString(),
        no_budget: true,
        requirements:
          'Looking for investing about 25 cr by November 2026.\nNo such preference\nHSR Layout',
        strict_area_match: true,
      });
      const hsrPlot = createTestProperty({
        type: 'Residential Plot',
        title: 'Residential Plot in Sector 6 HSR Layout',
        sublocality: 'HSR Layout',
        location: 'Sector 6 HSR Layout, Bangalore',
        latitude: 12.9157736,
        longitude: 77.6280642,
        price: 135_000_000,
      });

      const [match] = getMatchingContacts(hsrPlot, [contact]);

      expect(match?.details.type).toBe('match');
      expect(match?.details.location).toBe('match');
      expect(match?.score).toBeGreaterThanOrEqual(60);
    });

    it('respects AI-extracted excluded areas', () => {
      const contact = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        pref_areas: ['HSR Layout'],
        pref_excluded_areas: ['Whitefield'],
        pref_extracted_at: new Date().toISOString(),
      });
      const excluded = createTestProperty({
        type: 'Flat/ Apartment',
        sublocality: 'Whitefield',
        location: 'Whitefield',
      });
      expect(getMatchingContacts(excluded, [contact]).length).toBe(0);
    });

    it('matches when notes explicitly mention the project name (e.g. "SJR Blue Waters")', () => {
      const contact = createTestContact({
        areas_of_interest: ['Whitefield'],
        requirements: 'looking for properties specifically in SJR Blue Waters',
      });

      const matchedProp = createTestProperty({
        project: 'SJR Blue Waters',
        sublocality: 'JP Nagar',
      });

      const results = getMatchingContacts(matchedProp, [contact]);
      expect(results.length).toBe(1);
      expect(results[0].details.location).toBe('match');
    });

    it('treats an "any …" entry among the stated areas as no location constraint', () => {
      const contact = createTestContact({
        property_interests: ['Vacant plot'],
        areas_of_interest: [
          'JP Nagar',
          'Indiranagar',
          'any commercial location',
        ],
      });
      const faraway = createTestProperty({
        type: 'Commercial Land',
        location: 'Bychapura, Karnataka',
        sublocality: 'Bychapura',
        city: 'Bychapura',
        latitude: 13.2334113,
        longitude: 77.7072594,
      });

      const results = getMatchingContacts(faraway, [contact]);
      expect(results.length).toBe(1);
      expect(results[0].details.location).toBe('unknown');
    });

    it('still ranks a real area hit beside a placeholder as a location match', () => {
      const contact = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        areas_of_interest: ['HSR Layout', 'Anywhere'],
        pref_extracted_at: new Date().toISOString(),
      });
      const property = createTestProperty({
        type: 'Flat/ Apartment',
        sublocality: 'HSR Layout',
      });

      const results = getMatchingContacts(property, [contact]);
      expect(results.length).toBe(1);
      expect(results[0].details.location).toBe('match');
    });

    it('does not read a locality that merely starts like a placeholder as one', () => {
      const contact = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        areas_of_interest: ['Anekal'],
        pref_extracted_at: new Date().toISOString(),
      });
      const property = createTestProperty({
        type: 'Flat/ Apartment',
        location: 'Whitefield, Bangalore',
        sublocality: 'Whitefield',
      });
      expect(getMatchingContacts(property, [contact]).length).toBe(0);
    });
  });

  describe('Budget applied last', () => {
    it('never matches a contact on budget alone', () => {
      const contact = createTestContact({
        min_budget: 5000000,
        max_budget: 15000000,
      });
      const property = createTestProperty({ price: 10000000 });
      expect(getMatchingContacts(property, [contact]).length).toBe(0);
    });

    it('excludes a type match whose stated budget is far below the price', () => {
      const contact = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        max_budget: 8000000, // 80L
        pref_extracted_at: new Date().toISOString(),
      });
      const property = createTestProperty({
        type: 'Flat/ Apartment',
        price: 15000000,
      }); // 1.5 Cr
      expect(getMatchingContacts(property, [contact]).length).toBe(0);
    });

    it('ignores a typed budget two orders of magnitude below the parse', () => {
      // A ₹5-6 Cr buyer whose min_budget was typed as "6" meaning six
      // crore. Six rupees as a floor let every cheap listing through.
      const contact = createTestContact({
        pref_property_types: ['Commercial Office'],
        min_budget: 6,
        max_budget: 50000000,
        pref_budget_min: 50000000,
        pref_budget_max: 60000000,
        pref_extracted_at: new Date().toISOString(),
      });
      const cheap = createTestProperty({
        type: 'Commercial Office',
        price: 19900000,
      });
      const inRange = createTestProperty({
        type: 'Commercial Office',
        price: 55000000,
      });

      expect(getMatchingContacts(cheap, [contact]).length).toBe(0);
      expect(getMatchingContacts(inRange, [contact]).length).toBe(1);
    });

    it('keeps near-miss budgets (within 10%) with a lower score', () => {
      const within = createTestContact({
        id: 'c-within',
        pref_property_types: ['Flat/ Apartment'],
        max_budget: 10000000,
        pref_extracted_at: new Date().toISOString(),
      });
      const nearMiss = createTestContact({
        id: 'c-near',
        pref_property_types: ['Flat/ Apartment'],
        max_budget: 9500000, // price is ~5% over
        pref_extracted_at: new Date().toISOString(),
      });
      const property = createTestProperty({
        type: 'Flat/ Apartment',
        price: 10000000,
      });

      const results = getMatchingContacts(property, [within, nearMiss]);
      expect(results.length).toBe(2);
      expect(results[0].contact.id).toBe('c-within');
      expect(
        results.find((r) => r.contact.id === 'c-near')?.details.budget
      ).toBe('partial');
    });

    it('excludes a type match whose stated max budget is far above the price', () => {
      const contact = createTestContact({
        pref_property_types: ['Residential House'],
        max_budget: 200000000, // 20 Cr
        pref_extracted_at: new Date().toISOString(),
      });
      const property = createTestProperty({
        type: 'Residential House',
        price: 43200000,
      }); // 4.32 Cr
      expect(getMatchingContacts(property, [contact]).length).toBe(0);
    });

    it('grades a price just under half the stated max as partial', () => {
      const contact = createTestContact({
        pref_property_types: ['Residential House'],
        max_budget: 200000000, // 20 Cr → implied floor 10 Cr, partial down to 8 Cr
        pref_extracted_at: new Date().toISOString(),
      });
      const property = createTestProperty({
        type: 'Residential House',
        price: 85000000,
      }); // 8.5 Cr
      const results = getMatchingContacts(property, [contact]);
      expect(results.length).toBe(1);
      expect(results[0].details.budget).toBe('partial');
    });

    it('[INB-029] reads a budget seeded from the enquired listing as a ceiling, not a floor', () => {
      const enquirer = createTestContact({
        pref_property_types: ['Residential House'],
        pref_areas: ['Horamavu'],
        pref_budget_max: 147000000, // the enquired listing's ₹14.70 Cr
        pref_listing_types: ['Sale'],
        pref_extracted_at: new Date().toISOString(),
      });
      const horamavuHouse = createTestProperty({
        type: 'Residential House',
        price: 35000000, // ₹3.5 Cr
        location: 'Banjara layout Horamavu main road, Horamavu, Bangalore',
        sublocality: 'Horamavu',
        listing_type: 'Sale',
      });

      expect(getMatchingContacts(horamavuHouse, [enquirer])).toHaveLength(0);

      const [result] = getMatchingContacts(horamavuHouse, [
        { ...enquirer, pref_budget_anchor: 147000000 },
      ]);
      expect(result?.details.budget).toBe('match');
      expect(
        getMatchingContacts(
          createTestProperty({
            type: 'Residential House',
            price: 170000000,
            location: 'Horamavu, Bangalore',
            sublocality: 'Horamavu',
            listing_type: 'Sale',
          }),
          [{ ...enquirer, pref_budget_anchor: 147000000 }]
        )
      ).toHaveLength(0);
    });

    it('[CNV-002] stretches an enquiry-anchored max by 15%, never a stated one', () => {
      // shirish enquired on a ₹8.4 Cr plot in JP Nagar 4th Phase; the
      // same-size plot in 2nd Phase at ₹9.6 Cr is what the agent shows
      // next. A stated ₹8.4 Cr budget keeps the 10% rule.
      const plot = createTestProperty({
        type: 'Commercial Plot',
        price: 96000000,
        location: 'JP Nagar 2nd Phase, Bangalore',
        sublocality: 'JP Nagar 2nd Phase',
        listing_type: 'Sale',
      });
      const anchored = createTestContact({
        property_interests: ['Commercial'],
        pref_areas: ['JP Nagar 4th Phase'],
        pref_budget_max: 84000000,
        pref_budget_anchor: 84000000,
        pref_listing_types: ['Sale'],
        pref_extracted_at: new Date().toISOString(),
      });
      const [result] = getMatchingContacts(plot, [anchored]);
      expect(result?.details.budget).toBe('partial');

      expect(
        getMatchingContacts(createTestProperty({ ...plot, price: 100000000 }), [
          anchored,
        ])
      ).toHaveLength(0);
      expect(
        getMatchingContacts(plot, [
          { ...anchored, pref_budget_anchor: null, max_budget: 84000000 },
        ])
      ).toHaveLength(0);
    });

    it('[CNV-002] keeps the stated-budget rule for a saved requirement profile whose max equals the enquired price', () => {
      const plot = createTestProperty({
        type: 'Commercial Plot',
        price: 96000000,
        location: 'JP Nagar 2nd Phase, Bangalore',
        sublocality: 'JP Nagar 2nd Phase',
        listing_type: 'Sale',
      });
      const profiled = createTestContact({
        pref_budget_anchor: 84000000,
        requirement_profiles: [
          {
            id: 'rp-1',
            title: 'Commercial plot',
            raw_text: 'Commercial plot in JP Nagar up to 8.4 Cr',
            source: 'manual',
            active: true,
            property_types: ['Commercial Plot'],
            property_categories: [],
            bhk_min: null,
            bhk_max: null,
            budget_min: null,
            budget_max: 84000000,
            land_area_min_sqft: null,
            land_area_max_sqft: null,
            areas: ['JP Nagar'],
            excluded_areas: [],
            projects: [],
            min_roi: null,
            listing_types: ['Sale'],
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ],
      });
      expect(getMatchingContacts(plot, [profiled])).toHaveLength(0);
    });

    it('[INB-029] ignores a locality the requirement history names once the contact has stated areas', () => {
      const hsrHouse = createTestProperty({
        type: 'Residential House',
        price: 40000000,
        location: 'Sector 2, HSR Layout, Bangalore',
        sublocality: 'HSR Layout',
        listing_type: 'Sale',
        latitude: null,
        longitude: null,
      });
      const restated = createTestContact({
        requirements: '4 BHK house in HSR Layout\nPreferred location: Horamavu',
        pref_property_types: ['Residential House'],
        pref_areas: ['Horamavu'],
        strict_area_match: true,
        pref_listing_types: ['Sale'],
        pref_extracted_at: new Date().toISOString(),
      });
      expect(getMatchingContacts(hsrHouse, [restated])).toHaveLength(0);

      const unextracted = createTestContact({
        requirements: '4 BHK house in HSR Layout',
        pref_property_types: ['Residential House'],
        pref_listing_types: ['Sale'],
        pref_extracted_at: new Date().toISOString(),
      });
      expect(getMatchingContacts(hsrHouse, [unextracted])).toHaveLength(1);
    });

    it('[INB-029] ignores a zone the requirement history names once the contact has stated areas', () => {
      const bellandurHouse = createTestProperty({
        type: 'Residential House',
        price: 40000000,
        location: 'Bellandur, Outer Ring Road, Bangalore',
        sublocality: 'Bellandur',
        listing_type: 'Sale',
        latitude: null,
        longitude: null,
      });
      const restated = createTestContact({
        requirements: '4 BHK house on ORR\nPreferred location: Horamavu',
        pref_property_types: ['Residential House'],
        pref_areas: ['Horamavu'],
        strict_area_match: true,
        pref_listing_types: ['Sale'],
        pref_extracted_at: new Date().toISOString(),
      });
      expect(getMatchingContacts(bellandurHouse, [restated])).toHaveLength(0);
    });

    it('[INB-029] keeps the implied floor once a stated budget replaces the enquiry anchor', () => {
      const contact = createTestContact({
        pref_property_types: ['Residential House'],
        pref_budget_max: 200000000,
        pref_budget_anchor: 147000000,
        pref_extracted_at: new Date().toISOString(),
      });
      const property = createTestProperty({
        type: 'Residential House',
        price: 43200000,
      });
      expect(getMatchingContacts(property, [contact])).toHaveLength(0);
    });

    it('lets an explicit min budget widen the band below the implied floor', () => {
      const contact = createTestContact({
        pref_property_types: ['Residential House'],
        min_budget: 20000000, // 2 Cr
        max_budget: 200000000, // 20 Cr
        pref_extracted_at: new Date().toISOString(),
      });
      const property = createTestProperty({
        type: 'Residential House',
        price: 43200000,
      }); // 4.32 Cr
      const results = getMatchingContacts(property, [contact]);
      expect(results.length).toBe(1);
      expect(results[0].details.budget).toBe('match');
    });

    it('extracts budget limits from notes text when no structured budget exists', () => {
      const contact = createTestContact({
        requirements: 'looking for office spaces under 1.5 Cr',
      });

      const cheapProp = createTestProperty({
        type: 'Commercial Office',
        price: 12000000,
      }); // 1.2 Cr
      const expensiveProp = createTestProperty({
        type: 'Commercial Office',
        price: 18000000,
      }); // 1.8 Cr

      expect(getMatchingContacts(cheapProp, [contact]).length).toBe(1);
      expect(getMatchingContacts(expensiveProp, [contact]).length).toBe(0);
    });

    it('keeps ceiling-only semantics for "under X" phrasing in text', () => {
      const contact = createTestContact({
        requirements: 'looking for office spaces under 1.5 Cr',
      });
      const farBelow = createTestProperty({
        type: 'Commercial Office',
        price: 5000000,
      }); // 50L, under half of 1.5 Cr
      const results = getMatchingContacts(farBelow, [contact]);
      expect(results.length).toBe(1);
      expect(results[0].details.budget).toBe('match');
    });

    it('implies no floor for an entry-band max ("Under ₹50 Lakh")', () => {
      const contact = createTestContact({
        pref_property_types: ['Residential Land/ Plot'],
        pref_budget_max: 5000000, // the bottom sale band
        pref_extracted_at: new Date().toISOString(),
      });
      const plot = createTestProperty({
        type: 'Residential Land/ Plot',
        price: 1500000,
      }); // 15L
      const results = getMatchingContacts(plot, [contact]);
      expect(results.length).toBe(1);
      expect(results[0].details.budget).toBe('match');
    });

    it('does not let a sale-scale max exclude rentals for a contact with no rent intent', () => {
      const contact = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        max_budget: 20000000, // 2 Cr purchase budget
        pref_extracted_at: new Date().toISOString(),
      });
      const rental = createTestProperty({
        type: 'Flat/ Apartment',
        listing_type: 'Rent',
        rent_per_month: 60000,
      });
      const results = getMatchingContacts(rental, [contact]);
      expect(results.length).toBe(1);
      expect(results[0].details.budget).toBe('match');
    });

    it('keeps the implied floor for a rent-intent contact with a rent-scale max', () => {
      const contact = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        pref_listing_types: ['Rent'],
        pref_budget_max: 100000, // ₹1L/month
        pref_extracted_at: new Date().toISOString(),
      });
      const cheapRental = createTestProperty({
        type: 'Flat/ Apartment',
        listing_type: 'Rent',
        rent_per_month: 25000,
      });
      expect(getMatchingContacts(cheapRental, [contact]).length).toBe(0);
    });
  });

  describe('BHK fit', () => {
    it('scores a BHK match above a BHK mismatch', () => {
      const wants3 = createTestContact({
        id: 'c-3bhk',
        pref_property_types: ['Flat/ Apartment'],
        pref_bhk_min: 3,
        pref_bhk_max: 3,
        pref_extracted_at: new Date().toISOString(),
      });
      const wants1 = createTestContact({
        id: 'c-1bhk',
        pref_property_types: ['Flat/ Apartment'],
        pref_bhk_min: 1,
        pref_bhk_max: 1,
        pref_extracted_at: new Date().toISOString(),
      });
      const property = createTestProperty({
        type: 'Flat/ Apartment',
        bedrooms: 3,
      });

      const results = getMatchingContacts(property, [wants1, wants3]);
      expect(results[0].contact.id).toBe('c-3bhk');
      expect(results[0].details.bhk).toBe('match');
      expect(results.find((r) => r.contact.id === 'c-1bhk')?.details.bhk).toBe(
        'mismatch'
      );
    });
  });

  describe('ROI yield matching', () => {
    it('matches an ROI-only investor when property yield meets the expectation', () => {
      const contact = createTestContact({ min_roi: 4 });
      const property = createTestProperty({ roi: 5 });
      const results = getMatchingContacts(property, [contact]);
      expect(results.length).toBe(1);
    });

    it('excludes when property ROI is below min_roi', () => {
      const contact = createTestContact({ min_roi: 5 });
      const property = createTestProperty({ roi: 4 });
      expect(getMatchingContacts(property, [contact]).length).toBe(0);
    });

    it('does not match a contact whose only signal is the no_budget flag', () => {
      const contact = createTestContact({ min_roi: null, no_budget: true });
      const property = createTestProperty({ roi: 4 });
      expect(getMatchingContacts(property, [contact]).length).toBe(0);
    });

    it('parses yield requirements from notes when no structured ROI exists', () => {
      const contact = createTestContact({
        min_roi: null,
        contact_notes: [
          { note_text: 'looking for yield > 5% on commercial spaces' },
        ],
      });
      const lowYieldProp = createTestProperty({ roi: 4 });
      const highYieldProp = createTestProperty({ roi: 6 });

      expect(getMatchingContacts(lowYieldProp, [contact]).length).toBe(0);
      expect(getMatchingContacts(highYieldProp, [contact]).length).toBe(1);
    });

    it('bypasses location for yield-matching commercial properties', () => {
      const contact = createTestContact({
        min_roi: 4.5,
        areas_of_interest: ['Indiranagar'],
      });
      const property = createTestProperty({
        location: 'Whitefield, Bangalore',
        sublocality: 'Whitefield',
        type: 'Commercial Office',
        roi: 5.0,
      });

      expect(getMatchingContacts(property, [contact]).length).toBe(1);
    });

    it('does NOT bypass location for residential properties matching yield', () => {
      const contact = createTestContact({
        min_roi: 4.5,
        areas_of_interest: ['Indiranagar'],
        strict_area_match: true,
      });
      const property = createTestProperty({
        location: 'Whitefield, Bangalore',
        sublocality: 'Whitefield',
        type: 'Residential Apartment',
        roi: 5.0,
      });

      expect(getMatchingContacts(property, [contact]).length).toBe(0);
    });
  });

  describe('Tenanted-only matching', () => {
    const buyer = createTestContact({
      pref_property_categories: ['commercial'],
      pref_requires_tenanted: true,
      pref_extracted_at: new Date().toISOString(),
    });

    it('accepts a property with an explicit current tenant', () => {
      const property = createTestProperty({
        type: 'Commercial Office Space',
        floor_tenancies: [
          {
            floor: 'Third floor',
            area_sqft: 1391,
            tenant_name: 'Acme Pvt Ltd',
            monthly_rent: 90000,
            advance: null,
            lease_start: null,
            lease_end: null,
            lock_in_months: null,
            maintenance: null,
            notes: null,
          },
        ],
      });

      expect(getMatchingContacts(property, [buyer])).toHaveLength(1);
    });

    it('qualifies a verified tenant when occupancy is the only brief', () => {
      const occupancyOnlyBuyer = createTestContact({
        requires_tenanted: true,
      });
      const property = createTestProperty({
        floor_tenancies: [
          {
            floor: 'Ground floor',
            area_sqft: 1000,
            tenant_name: 'Current Tenant',
            monthly_rent: 75000,
            advance: null,
            lease_start: null,
            lease_end: null,
            lock_in_months: null,
            maintenance: null,
            notes: null,
          },
        ],
      });

      const [match] = getMatchingContacts(property, [occupancyOnlyBuyer]);
      expect(match?.score).toBeGreaterThanOrEqual(60);
    });

    it('keeps ordinary preferences useful when tenancy is also required', () => {
      const typedBuyer = createTestContact({
        pref_property_categories: ['commercial'],
        pref_requires_tenanted: true,
        pref_extracted_at: new Date().toISOString(),
      });
      const property = createTestProperty({
        type: 'Commercial Office Space',
        description: 'Pre-leased office asset for sale',
      });

      const [match] = getMatchingContacts(property, [typedBuyer]);
      expect(match?.score).toBeGreaterThan(60);
      expect(match?.score).toBeLessThan(100);
    });

    it('preserves BHK ranking differences below the tenancy threshold', () => {
      const buyerWithBhk = createTestContact({
        pref_property_categories: ['commercial'],
        pref_bhk_min: 2,
        pref_bhk_max: 2,
        pref_requires_tenanted: true,
        pref_extracted_at: new Date().toISOString(),
      });
      const base = {
        type: 'Commercial Office Space',
        description: 'Pre-leased office asset for sale',
      };

      const [bhkMatch] = getMatchingContacts(
        createTestProperty({ ...base, bedrooms: 2 }),
        [buyerWithBhk]
      );
      const [bhkMismatch] = getMatchingContacts(
        createTestProperty({ ...base, bedrooms: 1 }),
        [buyerWithBhk]
      );

      expect(bhkMatch.score).toBeGreaterThan(bhkMismatch.score);
    });

    it('rejects a vacant listing even when projected rent and ROI are filled', () => {
      const property = createTestProperty({
        type: 'Commercial Office Space',
        description: 'Available for rent or sale',
        rental_income: 90000,
        roi: 5.43,
        floor_tenancies: [],
      });

      expect(getMatchingContacts(property, [buyer])).toHaveLength(0);
    });

    it('recognizes an existing free-text pre-leased requirement', () => {
      const contact = createTestContact({
        requirements:
          'Interested only in an already rented out commercial property',
        pref_property_categories: ['commercial'],
        pref_extracted_at: null,
      });
      const property = createTestProperty({
        type: 'Commercial Office Space',
        description: 'Pre-leased office asset for sale',
      });

      expect(getMatchingContacts(property, [contact])).toHaveLength(1);
    });

    it('lets an explicit Any occupancy choice clear an older text preference', () => {
      const contact = createTestContact({
        requirements: 'Previously asked for a pre-leased commercial property',
        requires_tenanted: false,
        pref_property_categories: ['commercial'],
        pref_extracted_at: new Date().toISOString(),
      });
      const vacant = createTestProperty({
        type: 'Commercial Office Space',
        description: 'Vacant and ready for occupation',
      });

      expect(getMatchingContacts(vacant, [contact])).toHaveLength(1);
    });

    it('does not invert a negated legacy occupancy requirement', () => {
      const contact = createTestContact({
        requirements: 'Commercial office, not tenanted and not pre-leased',
        pref_property_categories: ['commercial'],
        pref_extracted_at: null,
      });

      expect(
        getMatchingContacts(createTestProperty({}), [contact])
      ).toHaveLength(1);
    });

    it('trusts a completed false extraction over older positive wording', () => {
      const contact = createTestContact({
        requirements: 'Previously asked for a pre-leased asset',
        pref_property_categories: ['commercial'],
        pref_requires_tenanted: false,
        pref_extracted_at: '2026-09-14T00:00:00Z',
      });

      expect(
        getMatchingContacts(createTestProperty({}), [contact])
      ).toHaveLength(1);
    });

    it('does not treat negated or former listing copy as current tenancy', () => {
      expect(
        isCurrentlyTenanted({ description: 'Not currently tenanted' })
      ).toBe(false);
      expect(isCurrentlyTenanted({ title: 'Formerly tenanted asset' })).toBe(
        false
      );
      expect(isCurrentlyTenanted({ notes: 'Not pre-leased' })).toBe(false);
      expect(
        isCurrentlyTenanted({ description: 'Not a pre-leased property' })
      ).toBe(false);
      expect(
        isCurrentlyTenanted({
          description: 'Not an income-generating property',
        })
      ).toBe(false);
      expect(
        isCurrentlyTenanted({ description: 'Not currently a pre-leased asset' })
      ).toBe(false);
      expect(
        isCurrentlyTenanted({
          description: 'Not currently an income-generating property',
        })
      ).toBe(false);
    });
  });

  describe('Ranking', () => {
    it('ranks type+location+budget above type+budget above type-only', () => {
      const full = createTestContact({
        id: 'c-full',
        pref_property_types: ['Flat/ Apartment'],
        pref_areas: ['HSR Layout'],
        max_budget: 12000000,
        pref_extracted_at: new Date().toISOString(),
      });
      const typeBudget = createTestContact({
        id: 'c-type-budget',
        pref_property_types: ['Flat/ Apartment'],
        max_budget: 12000000,
        pref_extracted_at: new Date().toISOString(),
      });
      const typeOnly = createTestContact({
        id: 'c-type',
        pref_property_types: ['Flat/ Apartment'],
        pref_extracted_at: new Date().toISOString(),
      });
      const property = createTestProperty({
        type: 'Flat/ Apartment',
        sublocality: 'HSR Layout',
        price: 10000000,
      });

      const results = getMatchingContacts(property, [
        typeOnly,
        typeBudget,
        full,
      ]);
      expect(results.map((r) => r.contact.id)).toEqual([
        'c-full',
        'c-type-budget',
        'c-type',
      ]);
    });
  });

  describe('Strict Area, Land ROI Bypass, and Min Budget 20% Gap logic', () => {
    it('[CNV-002] places a phase of a known locality at that locality for the strict radius', () => {
      // "JP Nagar 4th Phase" has no coordinates of its own; an exact-key
      // miss used to skip the radius check and fall back to a substring
      // test that no other phase could pass.
      const secondPhasePlot = createTestProperty({
        type: 'Commercial Plot',
        price: 80000000,
        location: 'JP Nagar 2nd Phase, Bangalore',
        sublocality: 'JP Nagar 2nd Phase',
        latitude: 12.9119,
        longitude: 77.5951,
        listing_type: 'Sale',
      });
      const contact = createTestContact({
        property_interests: ['Commercial'],
        pref_areas: ['JP Nagar 4th Phase'],
        strict_area_match: true,
        pref_listing_types: ['Sale'],
        pref_extracted_at: new Date().toISOString(),
      });
      const [result] = getMatchingContacts(secondPhasePlot, [contact]);
      expect(result?.details.location).toBe('match');

      const whitefieldPlot = createTestProperty({
        ...secondPhasePlot,
        location: 'Whitefield, Bangalore',
        sublocality: 'Whitefield',
        latitude: 12.9698,
        longitude: 77.75,
      });
      expect(getMatchingContacts(whitefieldPlot, [contact])).toHaveLength(0);
    });

    it('bypasses ROI expectation mismatch for raw land properties', () => {
      const contact = createTestContact({
        min_roi: 8.0,
        property_interests: ['Vacant plot'],
      });
      const landProperty = createTestProperty({
        type: 'Commercial Land',
        price: 400000000,
        roi: null,
      });

      const results = getMatchingContacts(landProperty, [contact]);
      expect(results.length).toBe(1);
      expect(results[0].details.roi).toBe('unknown');
    });

    it('matches within 20 kms if strict_area_match is false, but mismatches if strict_area_match is true and distance is > 5 kms', () => {
      // Kasturi Nagar to Indiranagar is ~3.6 kms
      const contactNonStrict = createTestContact({
        id: 'c-non-strict',
        areas_of_interest: ['Indiranagar'],
        strict_area_match: false,
      });
      const contactStrict = createTestContact({
        id: 'c-strict',
        areas_of_interest: ['Indiranagar'],
        strict_area_match: true,
      });

      const kasturiNagarProp = createTestProperty({
        sublocality: 'Kasturi Nagar',
        type: 'Flat/ Apartment',
      });

      const results = getMatchingContacts(kasturiNagarProp, [
        contactNonStrict,
        contactStrict,
      ]);
      // Both match since 3.6 km is <= 5 km and <= 20 km
      expect(results.map((r) => r.contact.id)).toContain('c-non-strict');
      expect(results.map((r) => r.contact.id)).toContain('c-strict');

      // Whitefield to Indiranagar is ~11.8 kms
      const whitefieldProp = createTestProperty({
        sublocality: 'Whitefield',
        type: 'Flat/ Apartment',
      });

      const resultsWhitefield = getMatchingContacts(whitefieldProp, [
        contactNonStrict,
        contactStrict,
      ]);
      // Only non-strict matches since 11.8 km is <= 20 km but > 5 km
      expect(resultsWhitefield.map((r) => r.contact.id)).toContain(
        'c-non-strict'
      );
      expect(resultsWhitefield.map((r) => r.contact.id)).not.toContain(
        'c-strict'
      );
    });

    it('radius-matches areas outside the static locality table via stored Google coordinates', () => {
      // "Surya City Phase 2" is not in BANGALORE_LOCALITIES_COORDS — without
      // stored coordinates it can only substring-match. With coordinates it
      // must participate in proximity matching.
      const contactNear = createTestContact({
        id: 'c-geo-near',
        areas_of_interest: ['Surya City Phase 2'],
        areas_of_interest_geo: [
          { name: 'Surya City Phase 2', lat: 12.98, lng: 77.76 },
        ],
        strict_area_match: true,
      });
      const contactFar = createTestContact({
        id: 'c-geo-far',
        areas_of_interest: ['Surya City Phase 2'],
        areas_of_interest_geo: [
          { name: 'Surya City Phase 2', lat: 13.5, lng: 78.3 },
        ], // ~85 km away
        strict_area_match: false,
      });

      const property = createTestProperty({
        sublocality: 'Some Unknown Layout',
        latitude: 12.97,
        longitude: 77.75,
        type: 'Flat/ Apartment',
      });

      const results = getMatchingContacts(property, [contactNear, contactFar]);
      // ~1.6 km away → matches even with strict (5 km) radius
      expect(results.map((r) => r.contact.id)).toContain('c-geo-near');
      // ~85 km away → outside even the relaxed 20 km radius
      expect(results.map((r) => r.contact.id)).not.toContain('c-geo-far');
    });

    it('prefers contact-stored coordinates over the static locality table', () => {
      // Static table places Indiranagar ~3.6 km from Kasturi Nagar (a match),
      // but the contact's stored coordinates for "Indiranagar" point far away
      // — the stored coordinates must win.
      const contact = createTestContact({
        id: 'c-geo-override',
        areas_of_interest: ['Indiranagar'],
        areas_of_interest_geo: [{ name: 'Indiranagar', lat: 13.5, lng: 78.3 }],
        strict_area_match: false,
      });

      const kasturiNagarProp = createTestProperty({
        sublocality: 'Kasturi Nagar',
        type: 'Flat/ Apartment',
      });

      const results = getMatchingContacts(kasturiNagarProp, [contact]);
      expect(results.map((r) => r.contact.id)).not.toContain('c-geo-override');
    });

    it('allows a 20% budget gap tolerance on the minimum budget side', () => {
      const contact = createTestContact({
        min_budget: 500000000, // 50 Cr
        max_budget: 800000000, // 80 Cr
        property_interests: ['Vacant plot'],
      });
      const property = createTestProperty({
        type: 'Commercial Land',
        price: 400000000, // 40 Cr (exactly 80% of min_budget)
      });

      const results = getMatchingContacts(property, [contact]);
      expect(results.length).toBe(1);
      expect(results[0].details.budget).toBe('partial');
    });
  });

  describe('Named-project signal (pref_projects)', () => {
    it('finds a named project stored only as an internal property tag', () => {
      const contact = createTestContact({
        pref_projects: ['Lotus'],
        pref_extracted_at: new Date().toISOString(),
      });
      const prop = createTestProperty({
        title: 'Commercial opportunity',
        project: undefined,
        tags: ['LOTUS'],
      });

      const results = getMatchingContacts(prop, [contact]);
      expect(results).toHaveLength(1);
      expect(results[0].details.project).toBe('match');
      expect(results[0].score).toBeGreaterThanOrEqual(60);
    });

    it('matches a property in a named project via the project field', () => {
      const contact = createTestContact({
        pref_projects: ['Purva Vantage'],
        pref_extracted_at: new Date().toISOString(),
      });
      const prop = createTestProperty({
        project: 'Purva Vantage',
        type: 'Flat/ Apartment',
      });
      const results = getMatchingContacts(prop, [contact]);
      expect(results.length).toBe(1);
      expect(results[0].details.project).toBe('match');
      expect(results[0].matchedFields.project).toBe(true);
      expect(results[0].score).toBeGreaterThanOrEqual(60);
    });

    it('matches when the project name appears in the property title', () => {
      const contact = createTestContact({
        pref_projects: ['DSR Rainbow Heights'],
        pref_extracted_at: new Date().toISOString(),
      });
      const prop = createTestProperty({
        title: '2 BHK in DSR Rainbow Heights, HSR',
        project: undefined,
      });
      const results = getMatchingContacts(prop, [contact]);
      expect(results.length).toBe(1);
      expect(results[0].details.project).toBe('match');
    });

    it('does not match a contact who did not name the project', () => {
      const contact = createTestContact({
        pref_projects: ['Purva Vantage'],
        pref_extracted_at: new Date().toISOString(),
      });
      const prop = createTestProperty({
        project: 'Prestige Lakeside',
        type: 'Flat/ Apartment',
        location: 'Whitefield',
      });
      expect(getMatchingContacts(prop, [contact]).length).toBe(0);
    });

    it('surfaces a named project even when the property type conflicts', () => {
      const contact = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        pref_projects: ['Meenakshi Classic'],
        pref_extracted_at: new Date().toISOString(),
      });
      const prop = createTestProperty({
        type: 'Residential Plot',
        project: 'Meenakshi Classic Sector 1',
      });
      const results = getMatchingContacts(prop, [contact]);
      expect(results.length).toBe(1);
      expect(results[0].details.project).toBe('match');
    });

    it('lets a named project win over an excluded-area overlap', () => {
      const contact = createTestContact({
        pref_projects: ['Purva Vantage'],
        pref_excluded_areas: ['HSR Layout'],
        pref_extracted_at: new Date().toISOString(),
      });
      const prop = createTestProperty({
        project: 'Purva Vantage',
        location: 'HSR Layout, Bangalore',
        type: 'Flat/ Apartment',
      });
      const results = getMatchingContacts(prop, [contact]);
      expect(results.length).toBe(1);
      expect(results[0].details.project).toBe('match');
    });

    it('ranks a project match above a plain locality match', () => {
      const projectContact = createTestContact({
        id: 'c-proj',
        pref_projects: ['Purva Vantage'],
        pref_extracted_at: new Date().toISOString(),
      });
      const areaContact = createTestContact({
        id: 'c-area',
        pref_areas: ['HSR Layout'],
        pref_extracted_at: new Date().toISOString(),
      });
      const prop = createTestProperty({
        project: 'Purva Vantage',
        location: 'HSR Layout, Bangalore',
        type: 'Flat/ Apartment',
      });
      const results = getMatchingContacts(prop, [projectContact, areaContact]);
      expect(results[0].contact.id).toBe('c-proj');
    });

    it('reads the agent-entered watchlist as well as the AI-extracted one', () => {
      const contact = createTestContact({
        projects_of_interest: ['Purva Westend'],
      });
      const prop = createTestProperty({
        project: 'Purva Westend',
        type: 'Flat/ Apartment',
      });
      const results = getMatchingContacts(prop, [contact]);
      expect(results.length).toBe(1);
      expect(results[0].details.project).toBe('match');
    });

    it('matches a builder shorthand against the registered project name', () => {
      const contact = createTestContact({
        projects_of_interest: ['Purva Westend'],
      });
      const prop = createTestProperty({
        project: 'Puravankara Westend',
        type: 'Flat/ Apartment',
      });
      expect(getMatchingContacts(prop, [contact])[0].details.project).toBe(
        'match'
      );
    });
  });

  describe('Dead and archived contacts (migration 230)', () => {
    it('excludes a lead who closed their enquiry from a perfect match', () => {
      const contact = createTestContact({
        is_dead: true,
        property_interests: ['Flat/ Apartment'],
        areas_of_interest: ['HSR Layout'],
        max_budget: 20000000,
      });
      const prop = createTestProperty({
        type: 'Flat/ Apartment',
        location: 'HSR Layout, Bangalore',
        price: 15000000,
      });
      expect(getMatchingContacts(prop, [contact]).length).toBe(0);
    });

    it('excludes an archived contact', () => {
      const contact = createTestContact({
        is_archived: true,
        property_interests: ['Flat/ Apartment'],
      });
      const prop = createTestProperty({ type: 'Flat/ Apartment' });
      expect(getMatchingContacts(prop, [contact]).length).toBe(0);
    });

    it('outranks a named-project hit, which nothing else survives', () => {
      const contact = createTestContact({
        is_dead: true,
        projects_of_interest: ['Purva Westend'],
      });
      const prop = createTestProperty({
        project: 'Purva Westend',
        type: 'Flat/ Apartment',
      });
      expect(getMatchingContacts(prop, [contact]).length).toBe(0);
    });

    it('drops only the dead contact from a mixed list', () => {
      const dead = createTestContact({
        id: 'c-dead',
        is_dead: true,
        property_interests: ['Flat/ Apartment'],
      });
      const live = createTestContact({
        id: 'c-live',
        property_interests: ['Flat/ Apartment'],
      });
      const prop = createTestProperty({ type: 'Flat/ Apartment' });
      const results = getMatchingContacts(prop, [dead, live]);
      expect(results.map((r) => r.contact.id)).toEqual(['c-live']);
    });

    it('treats absent flags as live, so rows predating the columns still match', () => {
      const contact = createTestContact({
        property_interests: ['Flat/ Apartment'],
      });
      const prop = createTestProperty({ type: 'Flat/ Apartment' });
      expect(getMatchingContacts(prop, [contact]).length).toBe(1);
    });
  });

  describe('Parked requirements (requirement_active)', () => {
    it('excludes a parked contact from an otherwise perfect match', () => {
      const contact = createTestContact({
        requirement_active: false,
        property_interests: ['Flat/ Apartment'],
        areas_of_interest: ['HSR Layout'],
        max_budget: 20000000,
      });
      const prop = createTestProperty({
        type: 'Flat/ Apartment',
        location: 'HSR Layout, Bangalore',
        price: 15000000,
      });
      expect(getMatchingContacts(prop, [contact]).length).toBe(0);
    });

    it('outranks even a named-project hit, which nothing else survives', () => {
      const contact = createTestContact({
        requirement_active: false,
        projects_of_interest: ['Purva Westend'],
      });
      const prop = createTestProperty({
        project: 'Purva Westend',
        type: 'Flat/ Apartment',
      });
      expect(getMatchingContacts(prop, [contact]).length).toBe(0);
    });

    it('keeps matching once the requirement is live again', () => {
      const contact = createTestContact({
        requirement_active: true,
        property_interests: ['Flat/ Apartment'],
      });
      const prop = createTestProperty({ type: 'Flat/ Apartment' });
      expect(getMatchingContacts(prop, [contact]).length).toBe(1);
    });

    it('treats an absent flag as live, so rows predating the column still match', () => {
      const contact = createTestContact({
        property_interests: ['Flat/ Apartment'],
      });
      const prop = createTestProperty({ type: 'Flat/ Apartment' });
      expect(getMatchingContacts(prop, [contact]).length).toBe(1);
    });

    it('drops only the parked contact from a mixed list', () => {
      const parked = createTestContact({
        id: 'c-parked',
        requirement_active: false,
        property_interests: ['Flat/ Apartment'],
      });
      const live = createTestContact({
        id: 'c-live',
        property_interests: ['Flat/ Apartment'],
      });
      const prop = createTestProperty({ type: 'Flat/ Apartment' });
      const results = getMatchingContacts(prop, [parked, live]);
      expect(results.map((r) => r.contact.id)).toEqual(['c-live']);
    });
  });

  describe('Residential property interests', () => {
    it('matches a flat buyer to an apartment', () => {
      const contact = createTestContact({
        property_interests: ['Flat/ Apartment'],
      });
      const prop = createTestProperty({ type: 'Flat/ Apartment' });
      const results = getMatchingContacts(prop, [contact]);
      expect(results.length).toBe(1);
      expect(results[0].details.type).toBe('match');
    });

    it('keeps a flat buyer away from plots', () => {
      const contact = createTestContact({
        property_interests: ['Flat/ Apartment'],
      });
      const prop = createTestProperty({ type: 'Residential Land/ Plot' });
      expect(getMatchingContacts(prop, [contact]).length).toBe(0);
    });

    it('matches a villa buyer to a villa', () => {
      const contact = createTestContact({ property_interests: ['Villa'] });
      const prop = createTestProperty({ type: 'Villa' });
      expect(getMatchingContacts(prop, [contact])[0].details.type).toBe(
        'match'
      );
    });

    it('matches a commercial office seeker to office stock', () => {
      const contact = createTestContact({
        property_interests: ['Commercial Office Space'],
      });
      const prop = createTestProperty({ type: 'Commercial Office Space' });
      expect(getMatchingContacts(prop, [contact])[0].details.type).toBe(
        'match'
      );
    });

    // The lead answered "Land", then "Commercial or Semi commercial",
    // and was shown two residential plots under a line that read
    // "Perfect — commercial land, up to ₹8 Cr". 'plot' means land
    // rather than a building; it does not mean any sector will do, and
    // on its own it had been opening the gate to every plot in stock.
    it('keeps a commercial land buyer away from residential and farm plots', () => {
      const contact = createTestContact({
        pref_property_types: ['Commercial Land'],
        pref_property_categories: ['commercial', 'plot'],
        pref_extracted_at: new Date().toISOString(),
      });
      for (const type of ['Residential Land/ Plot', 'Agricultural Land']) {
        expect(
          getMatchingContacts(createTestProperty({ type }), [contact]).length,
          type
        ).toBe(0);
      }
    });

    it('still matches the commercial land that buyer asked for', () => {
      const contact = createTestContact({
        pref_property_types: ['Commercial Land'],
        pref_property_categories: ['commercial', 'plot'],
        pref_extracted_at: new Date().toISOString(),
      });
      const prop = createTestProperty({ type: 'Commercial Land' });
      expect(getMatchingContacts(prop, [contact])[0].details.type).toBe(
        'match'
      );
    });

    it('mirrors it: a residential plot buyer is not shown commercial land', () => {
      const contact = createTestContact({
        pref_property_categories: ['residential', 'plot'],
        pref_extracted_at: new Date().toISOString(),
      });
      const commercial = createTestProperty({ type: 'Commercial Land' });
      expect(getMatchingContacts(commercial, [contact]).length).toBe(0);
      const residential = createTestProperty({
        type: 'Residential Land/ Plot',
      });
      expect(getMatchingContacts(residential, [contact])[0].details.type).toBe(
        'partial'
      );
    });

    it('leaves a buyer who only said "land" open to every plot', () => {
      const contact = createTestContact({
        pref_property_categories: ['plot'],
        pref_extracted_at: new Date().toISOString(),
      });
      for (const type of [
        'Residential Land/ Plot',
        'Commercial Land',
        'Agricultural Land',
      ]) {
        const prop = createTestProperty({ type });
        expect(getMatchingContacts(prop, [contact])[0].details.type, type).toBe(
          'partial'
        );
      }
    });
  });

  describe('Strict project watchlist (strict_project_match)', () => {
    it('excludes a listing outside the watchlist that otherwise fits', () => {
      const contact = createTestContact({
        projects_of_interest: ['Purva Westend'],
        strict_project_match: true,
        pref_property_types: ['Flat/ Apartment'],
        pref_areas: ['HSR Layout'],
        max_budget: 20000000,
        pref_extracted_at: new Date().toISOString(),
      });
      const prop = createTestProperty({
        title: '2 BHK in SJR Blue Waters',
        project: 'SJR Blue Waters',
        type: 'Flat/ Apartment',
        location: 'HSR Layout, Bangalore',
        price: 15000000,
      });
      expect(getMatchingContacts(prop, [contact]).length).toBe(0);
    });

    it('still matches the watchlisted project', () => {
      const contact = createTestContact({
        projects_of_interest: ['Purva Westend'],
        strict_project_match: true,
        pref_property_types: ['Flat/ Apartment'],
        pref_extracted_at: new Date().toISOString(),
      });
      const prop = createTestProperty({
        project: 'Purva Westend',
        type: 'Flat/ Apartment',
        location: 'Kudlu, Bangalore',
      });
      const results = getMatchingContacts(prop, [contact]);
      expect(results.length).toBe(1);
      expect(results[0].details.project).toBe('match');
    });

    it('is inert when the watchlist is empty, so the flag alone excludes nobody', () => {
      const contact = createTestContact({
        strict_project_match: true,
        pref_property_types: ['Flat/ Apartment'],
        pref_extracted_at: new Date().toISOString(),
      });
      const prop = createTestProperty({
        type: 'Flat/ Apartment',
        project: 'SJR Blue Waters',
      });
      expect(getMatchingContacts(prop, [contact]).length).toBe(1);
    });

    it('does not gate contacts who left the flag off', () => {
      const contact = createTestContact({
        projects_of_interest: ['Purva Westend'],
        pref_property_types: ['Flat/ Apartment'],
        pref_extracted_at: new Date().toISOString(),
      });
      const prop = createTestProperty({
        type: 'Flat/ Apartment',
        project: 'SJR Blue Waters',
      });
      expect(getMatchingContacts(prop, [contact]).length).toBe(1);
    });
  });

  describe('Plot/built-up size band', () => {
    // "Looking for lesser dimensions" against a 4,200 sq.ft. plot: the
    // anchored cap (3,780) must actually exclude that plot, not grade
    // it a near-miss.
    const seeker = (over: Partial<Contact>) =>
      createTestContact({
        pref_property_types: ['Commercial Land'],
        pref_extracted_at: new Date().toISOString(),
        ...over,
      });
    const plot = (land_area: number, unit = 'sqft') =>
      createTestProperty({
        type: 'Commercial Land',
        land_area,
        land_area_unit: unit,
      });

    it('excludes a plot beyond the stated cap', () => {
      const contact = seeker({ pref_land_area_max_sqft: 3780 });
      expect(getMatchingContacts(plot(4200), [contact]).length).toBe(0);
    });

    it('matches inside the band and grades a near-miss partial', () => {
      const contact = seeker({ pref_land_area_max_sqft: 3780 });
      expect(getMatchingContacts(plot(2400), [contact])[0]?.details.size).toBe(
        'match'
      );
      expect(getMatchingContacts(plot(4000), [contact])[0]?.details.size).toBe(
        'partial'
      );
    });

    it('converts the property unit before comparing', () => {
      const contact = seeker({ pref_land_area_min_sqft: 40000 });
      // 1 acre = 43,560 sqft — inside the band despite the small figure.
      expect(
        getMatchingContacts(plot(1, 'acre'), [contact])[0]?.details.size
      ).toBe('match');
    });

    it('enforces a floor the same way', () => {
      const contact = seeker({ pref_land_area_min_sqft: 4000 });
      expect(getMatchingContacts(plot(1200), [contact]).length).toBe(0);
      expect(getMatchingContacts(plot(4200), [contact])[0]?.details.size).toBe(
        'match'
      );
    });

    it('[INB-005] offers the larger corner sites for a single stated figure, below exact fits', () => {
      const sixtyByForty = seeker({
        pref_land_area_min_sqft: 2400,
        pref_land_area_max_sqft: 2400,
      });
      const exact = getMatchingContacts(plot(2400), [sixtyByForty])[0];
      const near = getMatchingContacts(plot(2450), [sixtyByForty])[0];
      const corner = getMatchingContacts(plot(3114), [sixtyByForty])[0];
      expect(exact?.details.size).toBe('match');
      expect(near?.details.size).toBe('partial');
      expect(corner?.details.size).toBe('partial');
      expect(exact!.score).toBeGreaterThan(near!.score);
      expect(near!.score).toBeGreaterThan(corner!.score);
      expect(getMatchingContacts(plot(4000), [sixtyByForty])).toHaveLength(0);
      expect(getMatchingContacts(plot(1200), [sixtyByForty])).toHaveLength(0);
    });

    it('[INB-005] keeps the exact fit ahead of the corner site once a full brief clamps both at 100', () => {
      const fullBrief = createTestContact({
        pref_property_types: ['Residential Plot'],
        pref_areas: ['Vijaya Bank Layout'],
        pref_budget_max: 80_000_000,
        pref_land_area_min_sqft: 2400,
        pref_land_area_max_sqft: 2400,
        pref_extracted_at: new Date().toISOString(),
        strict_area_match: true,
      });
      const site = (id: string, land_area: number) =>
        createTestProperty({
          id,
          type: 'Residential Plot',
          sublocality: 'Vijaya Bank Layout',
          price: 60_000_000,
          land_area,
          land_area_unit: 'sqft',
        });
      const ranked = rankProperties(fullBrief, [
        site('corner', 3114),
        site('near', 2450),
        site('exact', 2400),
      ]);
      expect(ranked.map((m) => m.score)).toEqual([100, 100, 100]);
      expect(ranked.map((m) => m.property.id)).toEqual([
        'exact',
        'near',
        'corner',
      ]);
    });

    it('[RDR-003] scores an exact size fit at 15 and a near miss at 4', () => {
      const floor = createTestContact({
        pref_property_types: ['Residential Plot'],
        pref_land_area_min_sqft: 4000,
        pref_extracted_at: new Date().toISOString(),
      });
      const site = (land_area: number) =>
        createTestProperty({
          type: 'Residential Plot',
          land_area,
          land_area_unit: 'sqft',
        });
      expect(getMatchingContacts(site(4000), [floor])[0]?.score).toBe(60);
      expect(getMatchingContacts(site(9545), [floor])[0]?.score).toBe(60);
      expect(getMatchingContacts(site(3750), [floor])[0]?.score).toBe(49);
      expect(getMatchingContacts(site(1200), [floor])).toHaveLength(0);
    });

    it('keeps a stated band strict above its cap', () => {
      const banded = seeker({
        pref_land_area_min_sqft: 2000,
        pref_land_area_max_sqft: 2400,
      });
      expect(getMatchingContacts(plot(3114), [banded])).toHaveLength(0);
    });

    it('falls back to built-up area when there is no land figure', () => {
      const contact = createTestContact({
        pref_property_types: ['Flat/ Apartment'],
        pref_land_area_max_sqft: 1500,
        pref_extracted_at: new Date().toISOString(),
      });
      const flat = createTestProperty({
        type: 'Flat/ Apartment',
        area_sqft: 2400,
      });
      expect(getMatchingContacts(flat, [contact]).length).toBe(0);
    });

    it('stays unknown for a property with no size on file', () => {
      const contact = seeker({ pref_land_area_max_sqft: 3780 });
      const sizeless = createTestProperty({ type: 'Commercial Land' });
      expect(getMatchingContacts(sizeless, [contact])[0]?.details.size).toBe(
        'unknown'
      );
    });
  });
});

// Stage 2 of parties: a couple sharing one requirement produced two
// match sets, two Radar events and two lines in the buyer digest.
// Passing a party index makes the answer one row per deal.
describe('party collapse', () => {
  const parties = new Map([
    [
      'ravi',
      {
        id: 'party-1',
        name: null,
        kind: 'household' as const,
        primaryContactId: 'ravi',
        memberIds: ['ravi', 'pruthvi'],
      },
    ],
    [
      'pruthvi',
      {
        id: 'party-1',
        name: null,
        kind: 'household' as const,
        primaryContactId: 'ravi',
        memberIds: ['ravi', 'pruthvi'],
      },
    ],
  ]);

  const office = createTestProperty({
    type: 'Commercial Office',
    price: 10000000,
  });
  const buyer = (id: string, over: Partial<Contact> = {}) =>
    createTestContact({
      id,
      name: id,
      pref_property_types: ['Commercial Office'],
      pref_extracted_at: new Date().toISOString(),
      ...over,
    });

  it('returns one row per deal instead of one per person', () => {
    const results = getMatchingContacts(
      office,
      [buyer('ravi'), buyer('pruthvi')],
      parties
    );
    expect(results).toHaveLength(1);
    expect(results[0].party?.id).toBe('party-1');
    expect(results[0].alsoMatched?.map((c) => c.id)).toEqual(['pruthvi']);
  });

  // The brief often lives on only one of the two records, so the best
  // score is the party's true score — taking the primary's would
  // understate a deal whose preferences sit on the spouse.
  it('keeps the highest-scoring member as the row', () => {
    const results = getMatchingContacts(
      office,
      [
        buyer('ravi', { pref_property_types: [], pref_extracted_at: null }),
        buyer('pruthvi', { max_budget: 12000000, min_budget: 8000000 }),
      ],
      parties
    );
    expect(results).toHaveLength(1);
    expect(results[0].contact.id).toBe('pruthvi');
  });

  it('is per person again when no party index is passed', () => {
    expect(
      getMatchingContacts(office, [buyer('ravi'), buyer('pruthvi')])
    ).toHaveLength(2);
  });

  it('leaves a buyer who buys alone unannotated', () => {
    const results = getMatchingContacts(office, [buyer('solo')], parties);
    expect(results).toHaveLength(1);
    expect(results[0].party).toBeUndefined();
  });
});

describe('portal enquiry matching regression', () => {
  it('returns the exact live listing first before a generic brief exists', () => {
    const enquired = createTestProperty({
      id: 'prop-1072',
      title: 'Bilekahalli Plot',
      type: 'Residential Land/ Plot',
    });
    const unrelated = createTestProperty({
      id: 'prop-other',
      title: 'Unrelated Plot',
      type: 'Residential Land/ Plot',
    });
    const contact = createTestContact({
      last_inquired_property_id: enquired.id,
    });

    const matches = rankProperties(contact, [unrelated, enquired]);

    expect(matches.map((match) => match.property.id)).toEqual(['prop-1072']);
    expect(matches[0].score).toBe(100);
  });

  it('matches Bilekahalli for Vijaya Bank Layout and compares a per-sqft ceiling correctly', () => {
    const contact = createTestContact({
      pref_property_categories: ['plot'],
      pref_budget_max: 25_000,
      pref_areas: ['Vijaya Bank Layout'],
      pref_extracted_at: new Date().toISOString(),
      requirements:
        'Residential plot, 2,400 sq.ft near Vijaya Bank Layout. 25k psqft max',
      strict_area_match: true,
    });
    const property = createTestProperty({
      id: 'prop-1072',
      title: 'Bilekahalli Residential Plot',
      type: 'Residential Land/ Plot',
      location: 'Bilekahalli, Bannerghatta Road',
      price: 48_000_000,
      price_per_sqft: 20_000,
      land_area: 2_400,
      land_area_unit: 'sqft',
    });

    const [match] = getMatchingContacts(property, [contact]);

    expect(match?.details.location).toBe('match');
    expect(match?.details.budget).toBe('match');
  });

  it('accepts the common Vijay Bank spelling variant', () => {
    const contact = createTestContact({
      pref_property_categories: ['plot'],
      pref_areas: ['Vijay Bank Layout'],
      pref_extracted_at: new Date().toISOString(),
      strict_area_match: true,
    });
    const property = createTestProperty({
      type: 'Residential Land/ Plot',
      location: 'Bilekahalli',
    });

    expect(getMatchingContacts(property, [contact])).toHaveLength(1);
  });
});

describe('independent additional requirement profiles', () => {
  const sidharth = createTestContact({
    id: 'sidharth',
    name: 'Sidharth',
    pref_property_types: ['Commercial Land'],
    pref_areas: ['Akshayanagar'],
    pref_land_area_min_sqft: 43_560,
    pref_land_area_max_sqft: 43_560,
    pref_extracted_at: '2026-08-01T00:00:00Z',
    requirement_profiles: [
      {
        id: 'dabaspete-warehouse',
        title: 'Dabaspete · 2 acres–3 acres · Industrial Land',
        raw_text:
          'For Dabaspete, 2/3 acre, for cold storage/warehouse on or close to STRR',
        source: 'personal_whatsapp',
        active: true,
        property_types: ['Industrial Land'],
        property_categories: ['industrial'],
        bhk_min: null,
        bhk_max: null,
        budget_min: null,
        budget_max: null,
        land_area_min_sqft: 87_120,
        land_area_max_sqft: 130_680,
        areas: ['Dabaspete', 'STRR'],
        excluded_areas: [],
        projects: [],
        min_roi: null,
        listing_types: [],
        created_at: '2026-08-18T00:00:00Z',
        updated_at: '2026-08-18T00:00:00Z',
      },
    ],
  });

  it('matches either saved brief and returns the real contact', () => {
    const originalBrief = createTestProperty({
      id: 'akshayanagar-acre',
      type: 'Commercial Land',
      location: 'Akshayanagar',
      land_area: 1,
      land_area_unit: 'acres',
    });
    const additionalBrief = createTestProperty({
      id: 'dabaspete-warehouse-site',
      type: 'Industrial Land',
      location: 'Dabaspete, close to STRR',
      land_area: 2.5,
      land_area_unit: 'acres',
    });

    expect(getMatchingContacts(originalBrief, [sidharth])[0]?.contact).toBe(
      sidharth
    );
    expect(getMatchingContacts(additionalBrief, [sidharth])[0]?.contact).toBe(
      sidharth
    );
  });

  it('does not cross-mix the area from one brief with the size from another', () => {
    const mixed = createTestProperty({
      type: 'Industrial Land',
      location: 'Dabaspete, close to STRR',
      land_area: 1,
      land_area_unit: 'acres',
    });

    expect(getMatchingContacts(mixed, [sidharth])).toHaveLength(0);
  });
});

describe('Residential Plot and Residential Land subtypes', () => {
  it('[INB-004] matches a plot seeker filed under the split taxonomy to plot listings first, houses after', () => {
    for (const stated of ['Residential Plot', 'Residential Land']) {
      const contact = createTestContact({
        pref_property_types: [stated],
        pref_property_categories: ['plot', 'residential'],
        pref_extracted_at: new Date().toISOString(),
      });
      const plot = createTestProperty({ type: 'Residential Land/ Plot' });
      const namedPlot = createTestProperty({ type: 'Residential Plot' });
      const house = createTestProperty({
        type: 'Residential House',
        bedrooms: 10,
      });

      expect(getMatchingContacts(plot, [contact])[0]?.details.type).toBe(
        'match'
      );
      expect(getMatchingContacts(namedPlot, [contact])[0]?.details.type).toBe(
        'match'
      );
      expect(getMatchingContacts(house, [contact])[0]?.details.type).toBe(
        'partial'
      );
    }
  });
});

describe('Named locality', () => {
  // Pramod, 18 September: "any site available for sale in Vijaya Bank
  // Layout 60x40". Inventory spells the layout "Vijayanbank"; the reply
  // carried a 10 BHK building, a villa in HSR Layout and a house in
  // Koramangala while four plots in the layout sat unmentioned.
  const vijayaBankLayout = { latitude: 12.8952, longitude: 77.6071 };
  const koramangala = { latitude: 12.9253, longitude: 77.6367 };

  const plotSeeker = (over: Partial<Contact> = {}) =>
    createTestContact({
      pref_property_types: ['Residential Plot'],
      pref_property_categories: ['plot', 'residential'],
      pref_areas: ['Vijaya Bank Layout'],
      pref_listing_types: ['Sale'],
      pref_land_area_min_sqft: 2400,
      pref_land_area_max_sqft: 2400,
      pref_extracted_at: new Date().toISOString(),
      strict_area_match: true,
      ...over,
    });

  const layoutPlot = createTestProperty({
    id: 'prop-1241',
    title: '#330, 2400 sqft East Facing Vacant Plot in Vijayabank Layout',
    type: 'Residential Land/ Plot',
    listing_type: 'Sale',
    location: 'Bannerghatta road, Vijayanbank layout, Bangalore, Karnataka',
    sublocality: 'Vijayanbank layout',
    land_area: 2400,
    land_area_unit: 'Sq.Ft.',
    price: 60_000_000,
    ...vijayaBankLayout,
  });
  const layoutHouse = createTestProperty({
    id: 'prop-1240',
    title: '#328, 2400 sqft east facing property for sale in Vijayabank Layout',
    type: 'Residential House',
    listing_type: 'Sale',
    location: 'Bannerghatta road, Vijayanbank layout, Bangalore, Karnataka',
    sublocality: 'Vijayanbank Layout',
    land_area: 2400,
    land_area_unit: 'Sq.Ft.',
    bedrooms: 4,
    price: 65_000_000,
    ...vijayaBankLayout,
  });
  const nearbyPlot = createTestProperty({
    id: 'prop-1056',
    title: 'Residential Plot in Koramangala',
    type: 'Residential Plot',
    listing_type: 'Sale',
    location: 'Koramangala, Bangalore, Karnataka',
    sublocality: 'Koramangala',
    land_area: 2400,
    land_area_unit: 'Sq.Ft.',
    price: 54_000_000,
    ...koramangala,
  });
  const nearbyHouse = createTestProperty({
    id: 'prop-1055',
    title: '6 BHK Residential House in Koramangala 1st Block',
    type: 'Residential House',
    listing_type: 'Sale',
    location: 'Koramangala 1st Block, Bangalore, Karnataka',
    sublocality: 'Koramangala 1st Block',
    land_area: 2400,
    land_area_unit: 'Sq.Ft.',
    bedrooms: 6,
    price: 96_000_000,
    ...koramangala,
  });

  it('[INB-004] finds the layout despite the spelling in inventory', () => {
    const [match] = getMatchingContacts(layoutPlot, [plotSeeker()]);
    expect(match?.details.type).toBe('match');
    expect(match?.details.location).toBe('match');
    expect(match?.details.named_area).toBe('match');
  });

  it('[INB-004] leads with the named layout, plots before houses, and only then nearby plots and houses', () => {
    const ranked = rankProperties(plotSeeker(), [
      nearbyHouse,
      nearbyPlot,
      layoutHouse,
      layoutPlot,
    ]);
    expect(ranked.map((m) => m.property.id)).toEqual([
      'prop-1241',
      'prop-1240',
      'prop-1056',
      'prop-1055',
    ]);
    expect(ranked[1].details.type).toBe('partial');
    expect(ranked[1].details.named_area).toBe('match');
    expect(ranked[2].details.named_area).toBe('unknown');
    expect(ranked[3].details.type).toBe('partial');
  });

  it('keeps a house in the named layout only within the stated sector', () => {
    const commercial = createTestProperty({
      type: 'Commercial Building',
      listing_type: 'Sale',
      sublocality: 'Vijaya Bank Layout',
      land_area: 2400,
      land_area_unit: 'Sq.Ft.',
      ...vijayaBankLayout,
    });
    expect(getMatchingContacts(commercial, [plotSeeker()])).toHaveLength(0);
  });

  it('is a location match whatever the coordinates say', () => {
    const misplaced = createTestProperty({
      type: 'Residential Plot',
      listing_type: 'Sale',
      sublocality: 'Vijaya Bank Layout',
      land_area: 2400,
      land_area_unit: 'Sq.Ft.',
      latitude: 13.2,
      longitude: 77.7,
    });
    const [match] = getMatchingContacts(misplaced, [plotSeeker()]);
    expect(match?.details.location).toBe('match');
  });

  it('[INB-004] does not read Vijayanagar into Vijaya Bank Layout', () => {
    const vijayanagarBuyer = plotSeeker({ pref_areas: ['Vijayanagar'] });
    const inTheLayout = createTestProperty({
      type: 'Residential Plot',
      listing_type: 'Sale',
      location: 'Vijaya Bank Layout, Bannerghatta Road',
      sublocality: 'Vijaya Bank Layout',
      land_area: 2400,
      land_area_unit: 'Sq.Ft.',
    });
    const inVijayanagar = createTestProperty({
      type: 'Residential Plot',
      listing_type: 'Sale',
      location: 'Vijaya Nagar 2nd Stage, Bengaluru',
      sublocality: 'Vijaya Nagar',
      land_area: 2400,
      land_area_unit: 'Sq.Ft.',
    });
    expect(getMatchingContacts(inTheLayout, [vijayanagarBuyer])).toHaveLength(
      0
    );
    const [match] = getMatchingContacts(inVijayanagar, [vijayanagarBuyer]);
    expect(match?.details.named_area).toBe('match');
  });

  it('[INB-004] does not treat the city as a named locality', () => {
    const elsewhere = plotSeeker({ pref_areas: ['Whitefield', 'Bangalore'] });
    expect(getMatchingContacts(layoutPlot, [elsewhere])).toHaveLength(0);
  });

  it('[INB-004] counts a city-only area as a partial location match', () => {
    const cityBuyer = plotSeeker({ pref_areas: ['Bengaluru'] });
    const unpinned = createTestProperty({
      type: 'Residential Plot',
      listing_type: 'Sale',
      location: 'Vijayanbank layout, Bangalore, Karnataka',
      sublocality: 'Vijayanbank layout',
      land_area: 2400,
      land_area_unit: 'Sq.Ft.',
    });
    const [match] = getMatchingContacts(unpinned, [cityBuyer]);
    expect(match?.details.location).toBe('partial');
    expect(match?.details.named_area).toBe('unknown');
    const [pinned] = getMatchingContacts(layoutPlot, [cityBuyer]);
    expect(pinned?.details.location).toBe('partial');
    expect(pinned?.details.named_area).toBe('unknown');
    for (const city of ['', 'Bangalore, Karnataka', 'Bengaluru Urban']) {
      const [listed] = getMatchingContacts(
        createTestProperty({
          type: 'Residential Plot',
          listing_type: 'Sale',
          location: 'Whitefield',
          city,
          land_area: 2400,
          land_area_unit: 'Sq.Ft.',
        }),
        [cityBuyer]
      );
      expect(listed?.details.location).toBe('partial');
    }
    const mysore = createTestProperty({
      type: 'Residential Plot',
      listing_type: 'Sale',
      location: 'Vijayanagar',
      city: 'Mysuru',
      land_area: 2400,
      land_area_unit: 'Sq.Ft.',
    });
    expect(getMatchingContacts(mysore, [cityBuyer])).toHaveLength(0);
  });

  it('does not treat a market zone as a named locality', () => {
    const zoneBuyer = plotSeeker({
      pref_areas: ['South Bengaluru'],
      pref_land_area_min_sqft: null,
      pref_land_area_max_sqft: null,
    });
    const [match] = getMatchingContacts(layoutPlot, [zoneBuyer]);
    expect(match?.details.location).toBe('match');
    expect(match?.details.named_area).toBe('unknown');
    const [house] = getMatchingContacts(layoutHouse, [zoneBuyer]);
    expect(house?.details.named_area).toBe('unknown');
    expect(house?.details.type).toBe('partial');
  });

  it('reads an excluded area with the same tolerance', () => {
    const contact = createTestContact({
      pref_property_types: ['Residential Plot'],
      pref_excluded_areas: ['Vijayanbank layout'],
      pref_extracted_at: new Date().toISOString(),
    });
    const excluded = createTestProperty({
      type: 'Residential Plot',
      sublocality: 'Vijaya Bank Layout',
    });
    const elsewhere = createTestProperty({
      type: 'Residential Plot',
      sublocality: 'HSR Layout',
    });
    expect(getMatchingContacts(excluded, [contact])).toHaveLength(0);
    expect(getMatchingContacts(elsewhere, [contact])).toHaveLength(1);
  });
});

describe('compareForBuyer', () => {
  const entry = (
    score: number,
    type: 'match' | 'partial' | 'mismatch',
    named: 'match' | 'unknown'
  ) => ({
    score,
    details: {
      type,
      location: 'match' as const,
      budget: 'unknown' as const,
      bhk: 'unknown' as const,
      roi: 'unknown' as const,
      named_area: named,
    },
  });

  it('orders by named locality, then type fit, then score', () => {
    const sorted = [
      entry(79, 'match', 'unknown'),
      entry(60, 'mismatch', 'match'),
      entry(99, 'match', 'match'),
      entry(100, 'match', 'match'),
      entry(70, 'partial', 'match'),
    ].sort(compareForBuyer);
    expect(sorted.map((e) => e.score)).toEqual([100, 99, 70, 60, 79]);
  });
});

describe('[CNV-016] facing, tower and floor range', () => {
  const brief = {
    pref_property_types: ['Flat/ Apartment'],
    pref_facing: ['East'],
    pref_towers: ['10'],
    pref_floor_min: 8,
    pref_floor_max: 28,
    pref_extracted_at: new Date().toISOString(),
  };
  const flat = (overrides: Partial<Property>) =>
    createTestProperty({ type: 'Flat/ Apartment', ...overrides });

  it('reads each of the three against the listing, and nothing when either side is silent', () => {
    expect(
      unitFit(
        { facing_direction: 'east', tower: 'Tower 10', floor_number: 12 },
        brief
      )
    ).toEqual({ facing: 'match', tower: 'match', floor: 'match' });
    expect(
      unitFit({ facing_direction: 'West', tower: 'B', floor_number: 3 }, brief)
    ).toEqual({ facing: 'mismatch', tower: 'mismatch', floor: 'mismatch' });
    expect(unitFit({}, brief)).toEqual({
      facing: 'unknown',
      tower: 'unknown',
      floor: 'unknown',
    });
    expect(
      unitFit({ facing_direction: 'East', tower: '10', floor_number: 12 }, {})
    ).toEqual({ facing: 'unknown', tower: 'unknown', floor: 'unknown' });
    expect(
      unitFit({ floor_number: 0 }, { pref_floor_min: 0, pref_floor_max: 0 })
        .floor
    ).toBe('match');
    expect(unitFit({ floor_number: 40 }, { pref_floor_min: 11 }).floor).toBe(
      'match'
    );
  });

  it('ranks the unit that fits above one that does not, and never drops the one that differs', () => {
    const contact = createTestContact(brief);
    const fits = getMatchingContacts(
      flat({ facing_direction: 'East', tower: '10', floor_number: 12 }),
      [contact]
    );
    const silent = getMatchingContacts(flat({}), [contact]);
    const differs = getMatchingContacts(
      flat({ facing_direction: 'West', tower: '4', floor_number: 2 }),
      [contact]
    );
    expect(fits[0].details).toMatchObject({
      facing: 'match',
      tower: 'match',
      floor: 'match',
    });
    expect(silent[0].details.facing).toBeUndefined();
    expect(differs).toHaveLength(1);
    expect(differs[0].details).toMatchObject({
      facing: 'mismatch',
      tower: 'mismatch',
      floor: 'mismatch',
    });
    expect(fits[0].score).toBeGreaterThan(silent[0].score);
    expect(silent[0].score).toBeGreaterThan(differs[0].score);
  });

  it('never lets a difference push a match that cleared the feed floor below it', () => {
    const contact = createTestContact({
      ...brief,
      pref_budget_max: 12000000,
    });
    const plain = createTestContact({
      pref_property_types: ['Flat/ Apartment'],
      pref_budget_max: 12000000,
      pref_extracted_at: new Date().toISOString(),
    });
    const listing = flat({
      facing_direction: 'West',
      tower: '4',
      floor_number: 2,
    });
    const [baseline] = getMatchingContacts(listing, [plain]);
    const [differs] = getMatchingContacts(listing, [contact]);
    expect(baseline.score).toBeGreaterThanOrEqual(MATCH_FEED_FLOOR);
    expect(baseline.score - 20).toBeLessThan(MATCH_FEED_FLOOR);
    expect(differs.score).toBe(MATCH_FEED_FLOOR);
  });

  it('never lets a fit lift a match that missed the feed floor above it', () => {
    const contact = createTestContact(brief);
    const [fits] = getMatchingContacts(
      flat({ facing_direction: 'East', tower: '10', floor_number: 12 }),
      [contact]
    );
    const [silent] = getMatchingContacts(flat({}), [contact]);
    expect(silent.score).toBeLessThan(MATCH_FEED_FLOOR);
    expect(silent.score + 15).toBeGreaterThanOrEqual(MATCH_FEED_FLOOR);
    expect(fits.score).toBe(MATCH_FEED_FLOOR - 1);
  });

  it('still separates listings for a brief whose score would cap at 100', () => {
    const contact = createTestContact({
      ...brief,
      pref_projects: ['Prestige Meridian'],
      pref_areas: ['HSR Layout'],
      pref_budget_max: 12000000,
    });
    const unit = (overrides: Partial<Property>) =>
      flat({ project: 'Prestige Meridian', ...overrides });
    const [fits] = getMatchingContacts(
      unit({ facing_direction: 'East', tower: '10', floor_number: 12 }),
      [contact]
    );
    const [differs] = getMatchingContacts(
      unit({ facing_direction: 'West', tower: '3', floor_number: 2 }),
      [contact]
    );
    expect(fits.score).toBe(100);
    expect(differs.score).toBe(80);
  });

  it('leaves a contact who states none of them scored exactly as before', () => {
    const plain = createTestContact({
      pref_property_types: ['Flat/ Apartment'],
      pref_extracted_at: new Date().toISOString(),
    });
    const bare = getMatchingContacts(flat({}), [plain]);
    const detailed = getMatchingContacts(
      flat({ facing_direction: 'West', tower: '4', floor_number: 2 }),
      [plain]
    );
    expect(detailed[0].score).toBe(bare[0].score);
    expect(detailed[0].details.facing).toBeUndefined();
  });
});
