import { describe, expect, it } from 'vitest';
import type { Property } from '@/types';
import { listingShareText as textIn } from './listing-share-text';

const listingShareText = (property: Property, currency = 'INR') =>
  textIn(property, currency);

describe('listingShareText', () => {
  const listing = {
    id: 'p1',
    title: '15000 sqft Residential Land in Koramangala',
    type: 'Residential Land/ Plot',
    listing_type: 'Sale',
    price: 450000000,
    location: 'Koramangala',
    sublocality: 'Koramangala',
    city: 'Bangalore',
    state: 'Karnataka',
    property_code: 'PROP-7',
    status: 'Available',
  } as unknown as Property;

  it('[CPL-037] words a listing by its title, code, status, price and place', () => {
    expect(listingShareText(listing)).toEqual({
      title: '15000 sqft Residential Land in Koramangala',
      facts: 'PROP-7 · Available · ₹45 Cr · Koramangala, Bangalore, Karnataka',
    });
    expect(
      listingShareText({ ...listing, project: 'Meridian Park' }).facts
    ).toBe('PROP-7 · Available · ₹45 Cr · Meridian Park');
    expect(
      listingShareText({
        ...listing,
        listing_type: 'Rent',
        rent_per_month: 95_000,
      } as Property).facts
    ).toContain('₹95,000/mo');
  });

  it('[CPL-037] gives a confidential listing only its neutral headline and price band', () => {
    const { title, facts } = listingShareText({
      ...listing,
      title: 'Rao family land, 80 Feet Road',
      project: 'Meridian Park',
      showcase_visibility: 'teaser',
    } as Property);
    expect(title).toBe('Residential Land/ Plot in Koramangala, Bangalore');
    expect(facts).toBe('Confidential listing · Guide price ₹45 Cr – ₹45.5 Cr');
  });

  it('[CPL-037] never falls back to the address of a listing whose location is guarded', () => {
    const address = {
      ...listing,
      sublocality: null,
      city: null,
      state: null,
      location: '12, 80 Feet Road',
    } as unknown as Property;
    expect(listingShareText(address).facts).toBe('PROP-7 · Available · ₹45 Cr');
    expect(
      listingShareText({ ...address, location_privacy: 'exact' } as Property)
        .facts
    ).toContain('12, 80 Feet Road');
  });

  it('[CPL-037] prices a listing in the account’s currency, and gives no rupee band in another', () => {
    const dubai = { ...listing, price: 2_500_000 } as Property;
    expect(listingShareText(dubai, 'AED').facts).toContain('2,500,000');
    expect(listingShareText(dubai, 'AED').facts).not.toMatch(/₹|Lakh|Cr/);
    expect(
      listingShareText(
        { ...dubai, showcase_visibility: 'teaser' } as Property,
        'AED'
      ).facts
    ).toBe('Confidential listing');
  });
});
