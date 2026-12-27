import { describe, it, expect } from 'vitest';
import {
  answerFromPropertyData,
  asksToIdentifyInPhoto,
  buildPropertyContext,
  PROPERTY_QA_SYSTEM_PROMPT,
  type QaProperty,
} from '@/lib/showcase/property-qa';

function makeProp(overrides: Partial<QaProperty> = {}): QaProperty {
  return {
    title: 'HSR 3BHK Apartment',
    type: 'Flat/ Apartment',
    listing_type: 'Sale',
    price: 15000000,
    rent_per_month: null,
    maintenance: null,
    advance: null,
    gst: null,
    location: 'HSR Layout',
    sublocality: 'Sector 2',
    city: 'Bengaluru',
    state: 'Karnataka',
    bedrooms: 3,
    bathrooms: 2,
    area_sqft: 1450,
    area_unit: 'sq.ft.',
    super_built_area: undefined,
    land_area: undefined,
    land_area_unit: undefined,
    facing_direction: 'East',
    features: ['Gym', 'Swimming Pool', 'Covered Parking'],
    nearby_highlights: ['Metro 500m', 'DPS School 1km'],
    property_code: 'CR-1042',
    project: 'Prestige Heights',
    rental_income: null,
    roi: null,
    dimensions: undefined,
    ...overrides,
  };
}

describe('answerFromPropertyData — structured answers', () => {
  it('answers price for a sale listing', () => {
    const r = answerFromPropertyData('how much is this property?', makeProp());
    expect(r.intent).toBe('price');
    expect(r.answer).toBe('The asking price is ₹1.50 Cr.');
  });

  it('answers rent (with maintenance) for a rent listing', () => {
    const prop = makeProp({
      listing_type: 'Rent',
      price: 0,
      rent_per_month: 35000,
      maintenance: 2000,
    });
    const r = answerFromPropertyData('what is the rent?', prop);
    expect(r.intent).toBe('rent');
    expect(r.answer).toContain('The monthly rent is ₹35,000.');
    expect(r.answer).toContain('Maintenance is ₹2,000/month.');
  });

  it('answers bedroom count', () => {
    expect(
      answerFromPropertyData('how many bedrooms?', makeProp()).answer
    ).toBe("It's a 3 BHK.");
  });

  it('answers bathroom count with pluralization', () => {
    expect(answerFromPropertyData('bathrooms?', makeProp()).answer).toBe(
      'It has 2 bathrooms.'
    );
    expect(
      answerFromPropertyData('bathroom?', makeProp({ bathrooms: 1 })).answer
    ).toBe('It has 1 bathroom.');
  });

  it('answers area/size', () => {
    const r = answerFromPropertyData('what is the size?', makeProp());
    expect(r.intent).toBe('area');
    expect(r.answer).toContain('1,450 sq.ft. built-up');
  });

  it('answers location and de-dupes repeated place names', () => {
    const r = answerFromPropertyData(
      'where is it located?',
      makeProp({
        location: 'Bengaluru',
        sublocality: 'HSR',
        city: 'Bengaluru',
        state: undefined,
      })
    );
    expect(r.intent).toBe('location');
    expect(r.answer).toBe("It's located in Bengaluru, HSR.");
  });

  it('answers amenities', () => {
    expect(
      answerFromPropertyData('what amenities does it have?', makeProp()).answer
    ).toContain('Gym, Swimming Pool, Covered Parking');
  });

  it('answers facing direction', () => {
    expect(
      answerFromPropertyData('which direction does it face?', makeProp()).answer
    ).toBe('It faces East.');
  });

  it('answers nearby highlights', () => {
    expect(
      answerFromPropertyData('what is nearby?', makeProp()).answer
    ).toContain('Metro 500m, DPS School 1km');
  });

  it('answers property type + sale/rent', () => {
    expect(
      answerFromPropertyData('what type of property is it?', makeProp()).answer
    ).toBe('This is a Flat/ Apartment listed for sale.');
  });

  it('prioritizes ROI intent over price for "rental income"', () => {
    const prop = makeProp({ rental_income: 40000, roi: 3.2 });
    const r = answerFromPropertyData('what is the rental income?', prop);
    expect(r.intent).toBe('roi');
    expect(r.answer).toContain('expected rental income ₹40,000/month');
    expect(r.answer).toContain('ROI/yield 3.2%'.replace('yield', 'yield'));
  });
});

describe('answerFromPropertyData — escalation to AI (null answer)', () => {
  it('returns null for an unmatched open-ended question', () => {
    expect(
      answerFromPropertyData('is the price negotiable?', makeProp())
    ).toEqual({ answer: null, intent: null });
  });

  it('returns null for a question we have no field for (floor)', () => {
    expect(answerFromPropertyData('which floor is it on?', makeProp())).toEqual(
      { answer: null, intent: null }
    );
  });

  it('escalates when the matched intent has no data (bedrooms on a plot)', () => {
    const plot = makeProp({
      type: 'Residential Land/ Plot',
      bedrooms: undefined,
    });
    const r = answerFromPropertyData('how many bedrooms?', plot);
    expect(r.intent).toBe('bedrooms');
    expect(r.answer).toBeNull();
  });

  it('returns null for an empty question', () => {
    expect(answerFromPropertyData('   ', makeProp())).toEqual({
      answer: null,
      intent: null,
    });
  });
});

describe('buildPropertyContext', () => {
  it('includes core fields and omits absent ones', () => {
    const ctx = buildPropertyContext(makeProp());
    expect(ctx).toContain('Title: HSR 3BHK Apartment');
    expect(ctx).toContain('Price: ₹1.50 Cr');
    expect(ctx).toContain('Bedrooms (BHK): 3');
    expect(ctx).toContain('Amenities: Gym, Swimming Pool, Covered Parking');
    expect(ctx).not.toContain('Land area');
    expect(ctx).not.toContain('Rent (per month)');
  });

  it('shows rent fields (not price) for a rental listing', () => {
    const ctx = buildPropertyContext(
      makeProp({ listing_type: 'Rent', price: 0, rent_per_month: 35000 })
    );
    expect(ctx).toContain('Rent (per month): ₹35,000');
    expect(ctx).not.toContain('Price:');
  });
});

// The JP Nagar thread of 7 October 2026: a buyer asked "Is this
// available for sale?" about a plot that had been Under Contract for
// nine days and was told "yes"; then asked "is it this pink house or
// the house next to it?" and was told nothing at all.
describe('[INB-032] availability is answered from the listing status', () => {
  const underContract = () =>
    makeProp({
      title: '#20, 2400 Sqft Commercial Plot on 100 feet JP Nagar 4th Phase.',
      type: 'Commercial Land',
      price: 84000000,
      status: 'Under Contract',
    });

  it.each([
    'Is this available for sale ?',
    'is it still available',
    'Still on the market?',
    'Has this been sold?',
    'Is the plot under contract',
    'can I still buy this',
    'is it already taken',
    'Is this still open?',
  ])('answers "%s" from the status, never the model', (q) => {
    const r = answerFromPropertyData(q, underContract());
    expect(r.intent).toBe('availability');
    expect(r.answer).toMatch(/under contract with another buyer/);
    expect(r.answer).not.toMatch(/currently available/);
  });

  it('[PRP-050] offers to confirm a brief on file instead of asking for one', () => {
    const r = answerFromPropertyData('is it sold?', underContract(), {
      briefOnFile: true,
    });
    expect(r.intent).toBe('availability');
    expect(r.answer).toMatch(/I already have your requirement on file/);
    expect(r.answer).not.toMatch(/share your requirements and budget/);
  });

  it('confirms an available sale listing, and a rental as for rent', () => {
    expect(
      answerFromPropertyData(
        'is this available?',
        makeProp({ status: 'Available' })
      ).answer
    ).toBe('Yes, this property is currently available for sale.');
    expect(
      answerFromPropertyData(
        'is it still available for rent',
        makeProp({
          status: 'Available',
          listing_type: 'Rent',
          rent_per_month: 35000,
        })
      ).answer
    ).toBe('Yes, this property is currently available for rent.');
  });

  it('treats a row without a status as available rather than escalating', () => {
    const r = answerFromPropertyData('is this available', makeProp());
    expect(r.intent).toBe('availability');
    expect(r.answer).toMatch(/^Yes, this property is currently available/);
  });

  it('says sold is sold, and never promises an update on it', () => {
    const r = answerFromPropertyData(
      'still available?',
      makeProp({ status: 'Sold' })
    );
    expect(r.answer).toMatch(/already been sold/);
    expect(r.answer).not.toMatch(/update you/);
  });

  it('tells a buyer the price of an under-contract listing together with its status', () => {
    const r = answerFromPropertyData('how much is it?', underContract());
    expect(r.intent).toBe('price');
    expect(r.answer).toBe(
      'The asking price is ₹8.40 Cr. Please note: this property is currently under contract with another buyer, but the deal is not closed yet.'
    );
  });

  it('adds no caveat to an available listing', () => {
    const r = answerFromPropertyData(
      'how much is it?',
      makeProp({ status: 'Available' })
    );
    expect(r.answer).toBe('The asking price is ₹1.50 Cr.');
  });

  it('puts the availability into the model grounding, worded as not available', () => {
    const ctx = buildPropertyContext(underContract());
    expect(ctx).toContain(
      'Availability: NOT available — currently under contract with another buyer, but the deal is not closed yet'
    );
    expect(buildPropertyContext(makeProp({ status: 'Available' }))).toContain(
      'Availability: Available'
    );
    expect(
      buildPropertyContext(makeProp({ status: 'Pending Review' }))
    ).toContain('Availability: Not yet confirmed');
    expect(PROPERTY_QA_SYSTEM_PROMPT).toMatch(
      /Availability line is authoritative/
    );
  });
});

describe('[INB-032] a question only a person can answer from the photo', () => {
  it.each([
    'Is it this pink house or house next to it ?',
    'which one is it in the photo',
    'is it the one on the left or right',
    'the blue building in the picture?',
    'Which plot is it, the corner one?',
  ])('escalates "%s" without a structured answer', (q) => {
    expect(asksToIdentifyInPhoto(q)).toBe(true);
    const r = answerFromPropertyData(
      q,
      makeProp({ type: 'Independent House' })
    );
    expect(r.answer).toBeNull();
    expect(r.intent).toBe('photo_identification');
  });

  it('leaves ordinary type, facing and photo questions alone', () => {
    for (const q of [
      'is it a villa or an apartment?',
      'can you send photos',
      'which direction does it face',
      'is this house 3 BHK?',
      'Which side is this property facing?',
      'which one do you recommend',
      'which plot has the better road access',
    ]) {
      expect(asksToIdentifyInPhoto(q), q).toBe(false);
    }
    const facing = answerFromPropertyData(
      'Which side is this property facing?',
      makeProp({ facing_direction: 'East' })
    );
    expect(facing.intent).toBe('facing');
    expect(facing.answer).toBe('It faces East.');
  });
});

describe('[INB-032] prices and places read the way the listing message wrote them', () => {
  it('quotes the price in crore, as the inventory card and the share message do', () => {
    const r = answerFromPropertyData(
      'what is the price',
      makeProp({ price: 84000000 })
    );
    expect(r.answer).toBe('The asking price is ₹8.40 Cr.');
    expect(buildPropertyContext(makeProp({ price: 84000000 }))).toContain(
      'Price: ₹8.40 Cr'
    );
    expect(buildPropertyContext(makeProp({ price: 4500000 }))).toContain(
      'Price: ₹45 Lakhs'
    );
  });

  it('does not repeat a locality the location line already carries', () => {
    const prop = makeProp({
      location: 'JP Nagar 4th Phase, Bangalore',
      sublocality: 'JP Nagar 4th Phase',
      city: 'Bangalore',
      state: 'Karnataka',
    });
    expect(buildPropertyContext(prop)).toContain(
      'Location: JP Nagar 4th Phase, Bangalore, Karnataka'
    );
    expect(answerFromPropertyData('where is it located', prop).answer).toBe(
      "It's located in JP Nagar 4th Phase, Bangalore, Karnataka."
    );
  });
});

// The Kundalahalli thread of 24 October 2026: a buyer sent a ₹20 Cr
// commercial building's card asked "Rent per month ?", "How old the
// building?" and "Rentals received on bank account?" — and was told
// "The asking price is ₹20 Cr." twice, because "rent" sat in the price
// matcher and the sale branch of its responder knows only the price.
describe('[INB-037] a rent question about a sale listing is never answered with the asking price', () => {
  const building = () =>
    makeProp({
      title: 'Commercial Building with 16000 Sq.Ft. Built-up Area',
      type: 'Commercial Building',
      price: 200000000,
      rental_income: 1000000,
      roi: 6,
      year_built: 2022,
    });

  it.each(['Rent per month ?', 'what is the rent', 'monthly rental?'])(
    'answers "%s" from the rental income',
    (q) => {
      const r = answerFromPropertyData(q, building());
      expect(r.intent).toBe('rent');
      expect(r.answer).toBe(
        'This property is listed for sale, not for rent; the expected rental income is ₹10 Lakhs/month (ROI/yield 6%).'
      );
    }
  );

  it.each([
    ["What's the rental income??", 'Commercial Plot'],
    ['Any rental returns from this site?', 'Residential Land/ Plot'],
    ['Any income from rent on this one?', 'Residential Plot'],
  ])('answers "%s" on a vacant %s for sale: no rental income', (q, type) => {
    const r = answerFromPropertyData(
      q,
      makeProp({ type, bedrooms: undefined, bathrooms: undefined })
    );
    expect(r.answer).toBe(
      "It's a vacant plot, so there's no rental income from it."
    );
  });

  it('never calls a land parcel, farmland, a building or a plot with recorded income vacant', () => {
    for (const type of [
      'Commercial Land',
      'Industrial Land',
      'Agricultural Land',
      'Commercial Building',
    ]) {
      expect(
        answerFromPropertyData("What's the rental income?", makeProp({ type }))
          .answer,
        type
      ).toBeNull();
    }
    expect(
      answerFromPropertyData(
        "What's the rental income?",
        makeProp({ type: 'Commercial Plot', rental_income: 50000 })
      ).answer
    ).toBe('Investment: expected rental income ₹50,000/month.');
    expect(
      answerFromPropertyData(
        "What's the rental income?",
        makeProp({
          type: 'Commercial Plot',
          listing_type: 'Rent',
          price: 0,
          rent_per_month: null,
        })
      ).answer
    ).toBeNull();
    expect(
      answerFromPropertyData(
        'What is the ROI?',
        makeProp({ type: 'Commercial Plot' })
      ).answer
    ).toBeNull();
  });

  it.each([
    'Can this plot be given on rent?',
    'Can I rent out the plot for parking?',
    'Can this plot be rented out?',
    'Is it rented out?',
    'If I rent out the plot, what rental income can I expect?',
    'What rental income if I give it on rent?',
    'What rental income if I build on it?',
    'Expected rental income after construction?',
    'Rent per month ?',
  ])('escalates "%s" on a plot rather than calling it vacant', (q) => {
    const r = answerFromPropertyData(q, makeProp({ type: 'Commercial Plot' }));
    expect(r.answer).toBeNull();
  });

  it('escalates a lease-term question that says the plot is rented out', () => {
    const r = answerFromPropertyData(
      'What is the lease term for which it is rented out?',
      makeProp({ type: 'Commercial Plot' })
    );
    expect(r.intent).toBe('lease');
    expect(r.answer).toBeNull();
  });

  it('escalates a rent question when the sale listing records no rental income', () => {
    const r = answerFromPropertyData('Rent per month ?', makeProp());
    expect(r.intent).toBe('rent');
    expect(r.answer).toBeNull();
  });

  it('still answers rent for a rental listing, and the price for a price question', () => {
    expect(
      answerFromPropertyData(
        'rent per month?',
        makeProp({ listing_type: 'Rent', price: 0, rent_per_month: 35000 })
      ).answer
    ).toBe('The monthly rent is ₹35,000.');
    expect(answerFromPropertyData('what is the price', building()).answer).toBe(
      'The asking price is ₹20 Cr.'
    );
  });

  it('escalates a lease-tenure question unless the lease term is recorded', () => {
    for (const prop of [
      building(),
      makeProp({ listing_type: 'Rent', price: 0, rent_per_month: 35000 }),
      makeProp({
        listing_type: 'Built to Suit',
        price: 0,
        rent_per_month: 500000,
        bts_lease_years: null,
      }),
    ]) {
      const r = answerFromPropertyData('what is the lease term', prop);
      expect(r.intent, prop.listing_type).toBe('lease');
      expect(r.answer, prop.listing_type).toBeNull();
    }
    const r = answerFromPropertyData(
      'tenure of the lease agreements with tenant',
      building()
    );
    expect(r.intent).toBe('lease');
    expect(r.answer).toBeNull();
    expect(
      answerFromPropertyData(
        'what is the lease term',
        makeProp({
          listing_type: 'Built to Suit',
          price: 0,
          rent_per_month: 500000,
          bts_lease_years: 9,
          bts_lock_in_years: 3,
        })
      ).answer
    ).toContain('Built to Suit lease with a 9-year term (3-year lock-in)');
  });

  it('still answers a question about a nearby bank from the highlights', () => {
    const r = answerFromPropertyData(
      'Is there a bank nearby?',
      makeProp({ nearby_highlights: ['SBI Bank 200m'] })
    );
    expect(r.intent).toBe('nearby');
    expect(r.answer).toBe('Nearby: SBI Bank 200m.');
    expect(
      answerFromPropertyData(
        'is it close to the bank?',
        makeProp({ nearby_highlights: ['SBI Bank 200m'] })
      ).intent
    ).toBe('nearby');
  });

  it('sends a question about how the rent is paid to a person or the model', () => {
    for (const q of [
      'Rentals received on bank account?',
      'is the rent paid by cheque or in cash',
      'what are the payment terms',
      'how is the rent paid?',
      'rent comes by cash or online?',
      'rent received via UPI?',
      'How do the tenants pay the rent, NEFT?',
    ]) {
      for (const prop of [
        building(),
        makeProp({ listing_type: 'Rent', price: 0, rent_per_month: 35000 }),
      ]) {
        expect(answerFromPropertyData(q, prop), q).toEqual({
          answer: null,
          intent: null,
        });
      }
    }
    expect(answerFromPropertyData('Rent per month ?', building()).intent).toBe(
      'rent'
    );
  });

  it('answers the age of the building from its year built', () => {
    const age = new Date().getFullYear() - 2022;
    for (const q of [
      'How old the building?',
      'how old is this building',
      'when was it built',
      'year of construction?',
    ]) {
      const r = answerFromPropertyData(q, building());
      expect(r.intent, q).toBe('age');
      expect(r.answer, q).toBe(
        `It was built in 2022, so it's about ${age} years old.`
      );
    }
    const unknown = answerFromPropertyData('How old the building?', makeProp());
    expect(unknown.intent).toBe('age');
    expect(unknown.answer).toBeNull();
    const future = answerFromPropertyData(
      'How old the building?',
      makeProp({ year_built: new Date().getFullYear() + 1 })
    );
    expect(future.intent).toBe('age');
    expect(future.answer).toBeNull();
    expect(buildPropertyContext(building())).toContain('Year built: 2022');
  });

  it('answers a plot or site measurement from the dimensions, never with the listing type', () => {
    for (const q of [
      'What is the Plot measurement ?',
      "Site measurement I'm asking",
      'is the site 40/60 or 50/80',
      'plot size?',
    ]) {
      const r = answerFromPropertyData(q, building());
      expect(r.intent, q).toBe('dimensions');
      expect(r.answer, q).toBeNull();
    }
    expect(
      answerFromPropertyData(
        'What is the Plot measurement ?',
        makeProp({ type: 'Commercial Building', dimensions: '50x80' })
      ).answer
    ).toBe('Plot dimensions: 50x80.');
  });

  it('answers every field a field-only message names', () => {
    const r = answerFromPropertyData(
      'location and measurement pls',
      makeProp({ dimensions: '30x40' })
    );
    expect(r.intent).toBe('location');
    expect(r.answer).toBe(
      "It's located in HSR Layout, Sector 2, Bengaluru, Karnataka. Plot dimensions: 30x40."
    );
    const partial = answerFromPropertyData('location and facing', makeProp());
    expect(partial.answer).toBe(
      "It's located in HSR Layout, Sector 2, Bengaluru, Karnataka. It faces East."
    );
    expect(
      answerFromPropertyData(
        'Location road width',
        makeProp({ road_width: 40, road_width_unit: 'ft' })
      ).answer
    ).toBe(
      "It's located in HSR Layout, Sector 2, Bengaluru, Karnataka. The approach road is 40 ft wide."
    );
    for (const q of ['Road width, location', 'price and location']) {
      expect(
        answerFromPropertyData(q, makeProp({ road_width: 40 })).intent
      ).toBe('location');
    }
    expect(answerFromPropertyData('Location road width', makeProp())).toEqual({
      answer: null,
      intent: 'road',
    });
    expect(
      answerFromPropertyData('Road width?', makeProp({ road_width: 30 })).answer
    ).toBe('The approach road is 30 ft wide.');
    expect(answerFromPropertyData('Price and possession', makeProp())).toEqual({
      answer: null,
      intent: null,
    });
    expect(answerFromPropertyData('price and deposit', makeProp())).toEqual({
      answer: null,
      intent: 'deposit',
    });
    expect(
      answerFromPropertyData('location and rent per month', makeProp())
    ).toEqual({ answer: null, intent: 'rent' });
  });

  it('answers "how wide is the plot" from the dimensions, never from the road', () => {
    const plot = makeProp({ road_width: 30, dimensions: '30x40' });
    for (const q of [
      'How wide is the plot?',
      'how wide is the site frontage?',
      'plot width?',
      'What are the plot dimensions?',
      'What are the dimensions of the plot?',
      'dimensions?',
      'measurements?',
    ]) {
      expect(answerFromPropertyData(q, plot)).toEqual({
        answer: 'Plot dimensions: 30x40.',
        intent: 'dimensions',
      });
    }
    expect(answerFromPropertyData('how wide is the road?', plot).answer).toBe(
      'The approach road is 30 ft wide.'
    );
  });

  it('lets lease and deposit questions escalate even when they mention rent', () => {
    const tenanted = makeProp({ rental_income: 1000000, roi: 6 });
    expect(
      answerFromPropertyData(
        'What is the lease period of the rental?',
        tenanted
      )
    ).toEqual({ answer: null, intent: 'lease' });
    expect(
      answerFromPropertyData('how much is the rent deposit', tenanted)
    ).toEqual({ answer: null, intent: 'deposit' });
    expect(
      answerFromPropertyData(
        'how much is the rent deposit',
        makeProp({
          listing_type: 'Rent',
          price: 0,
          rent_per_month: 35000,
          advance: 70000,
        })
      ).answer
    ).toBe('The monthly rent is ₹35,000. Advance/deposit is ₹70,000.');
  });

  it('says a rental answer once when several named fields share it', () => {
    const rental = makeProp({
      listing_type: 'Rent',
      price: 0,
      rent_per_month: 35000,
      advance: 70000,
      maintenance: 2000,
    });
    for (const q of [
      'price and deposit',
      'maintenance and deposit',
      'Rent per month, maintenance, deposit',
    ]) {
      const answer = answerFromPropertyData(q, rental).answer ?? '';
      expect(answer.match(/The monthly rent is ₹35,000\./g)).toHaveLength(1);
    }
  });

  it('escalates a rental deposit or maintenance question the listing does not record', () => {
    const bare = makeProp({
      listing_type: 'Rent',
      price: 0,
      rent_per_month: 35000,
      advance: null,
      maintenance: undefined,
    });
    for (const q of ['how much deposit?', 'advance?', 'Deposit']) {
      expect(answerFromPropertyData(q, bare)).toEqual({
        answer: null,
        intent: 'deposit',
      });
    }
    for (const q of ['maintenance?', 'what is the maintenance charge']) {
      expect(answerFromPropertyData(q, bare)).toEqual({
        answer: null,
        intent: 'maintenance',
      });
    }
    expect(answerFromPropertyData('maintenance and deposit', bare)).toEqual({
      answer: null,
      intent: 'maintenance',
    });
  });

  it('answers "is it for sale or rent" from the listing type, not the rent field', () => {
    for (const q of ['for sale or rent?', 'rent or sale?']) {
      expect(answerFromPropertyData(q, makeProp())).toEqual({
        answer: 'This is a Flat/ Apartment listed for sale.',
        intent: 'type',
      });
    }
    expect(
      answerFromPropertyData('Is it for sale or rent?', makeProp())
    ).toEqual({
      answer: 'Yes, this property is currently available for sale.',
      intent: 'availability',
    });
    expect(
      answerFromPropertyData(
        'sale or rent?',
        makeProp({ listing_type: 'Rent', price: 0, rent_per_month: 35000 })
      ).answer
    ).toBe('This is a Flat/ Apartment listed for rent.');
  });

  it('answers a land-size question from the land area when no dimensions are recorded', () => {
    const land = makeProp({
      type: 'Agricultural Land',
      dimensions: undefined,
      land_area: 5,
      land_area_unit: 'Acre',
    });
    const r = answerFromPropertyData('What is the land size?', land);
    expect(r.intent).toBe('dimensions');
    expect(r.answer).toBe('Land area: 5 Acre.');
    expect(
      answerFromPropertyData('plot measurement?', makeProp({ land_area: 2400 }))
        .answer
    ).toBe('Land area: 2,400 sq.ft.');
  });

  it('escalates a side measurement the listing does not record instead of quoting the land area', () => {
    const plot = makeProp({ dimensions: undefined, land_area: 2400 });
    for (const q of [
      'what is the frontage?',
      'how wide is the plot?',
      'length and breadth?',
      'What are the dimensions?',
    ]) {
      expect(answerFromPropertyData(q, plot)).toEqual({
        answer: null,
        intent: 'dimensions',
      });
    }
    expect(answerFromPropertyData('plot size?', plot).answer).toBe(
      'Land area: 2,400 sq.ft.'
    );
  });

  it('answers a question that names the plot by its sides from the field it asks for', () => {
    const plot = makeProp({
      type: 'Residential Land/ Plot',
      dimensions: '30x40',
      facing_direction: 'East',
    });
    expect(
      answerFromPropertyData('Where is the 30x40 site?', plot).intent
    ).toBe('location');
    expect(
      answerFromPropertyData('Is the 30x40 plot east facing?', plot).intent
    ).toBe('facing');
    expect(
      answerFromPropertyData('What is the location of Sy No 45/12 plot?', plot)
        .intent
    ).toBe('location');
    expect(answerFromPropertyData('is it 30x40?', plot).answer).toBe(
      'Plot dimensions: 30x40.'
    );
  });

  it('leaves 24/7, a date and built-in wardrobes to the matcher they belong to', () => {
    const r = answerFromPropertyData(
      'Is there 24/7 security?',
      makeProp({ dimensions: '50x80' })
    );
    expect(r.intent).toBe('amenities');
    expect(
      answerFromPropertyData(
        'can I see it on 15/08',
        makeProp({ dimensions: '50x80' })
      ).intent
    ).not.toBe('dimensions');
    const wardrobes = answerFromPropertyData(
      'Does it have built in wardrobes?',
      makeProp({ year_built: 2018 })
    );
    expect(wardrobes.intent).not.toBe('age');
    expect(wardrobes.answer).toBeNull();
    expect(
      answerFromPropertyData(
        'was it built in 2018?',
        makeProp({ year_built: 2018 })
      ).intent
    ).toBe('age');
  });

  it('answers maintenance on a sale listing from its own field, and never with the price', () => {
    expect(
      answerFromPropertyData('what is the maintenance', makeProp()).answer
    ).toBeNull();
    for (const q of ['How much is the maintenance?', 'maintenance cost?']) {
      const r = answerFromPropertyData(q, makeProp());
      expect(r.intent, q).toBe('maintenance');
      expect(r.answer, q).toBeNull();
    }
    for (const q of ['how much deposit', 'how much advance to pay?']) {
      const r = answerFromPropertyData(q, makeProp({ maintenance: 4500 }));
      expect(r.intent, q).toBe('deposit');
      expect(r.answer, q).toBeNull();
    }
    const jvDeal = {
      listing_type: 'JV/JD' as const,
      owner_share_percent: 40,
      builder_share_percent: 60,
    };
    expect(
      answerFromPropertyData('how much advance?', makeProp(jvDeal)).answer
    ).toBeNull();
    expect(
      answerFromPropertyData(
        'how much advance?',
        makeProp({ ...jvDeal, advance: 5000000 })
      ).answer
    ).toBe('The refundable advance is ₹50 Lakhs.');
    expect(
      answerFromPropertyData(
        'How much is the maintenance?',
        makeProp({ maintenance: 4500 })
      ).answer
    ).toBe('Maintenance is ₹4,500/month.');
    const jv = answerFromPropertyData(
      'what is the maintenance?',
      makeProp({
        listing_type: 'JV/JD',
        owner_share_percent: 40,
        builder_share_percent: 60,
      })
    );
    expect(jv.intent).toBe('maintenance');
    expect(jv.answer).toBeNull();
    expect(
      answerFromPropertyData(
        'what is the maintenance',
        makeProp({ maintenance: 4500 })
      ).answer
    ).toBe('Maintenance is ₹4,500/month.');
    expect(
      answerFromPropertyData(
        'how much advance',
        makeProp({
          listing_type: 'Rent',
          price: 0,
          rent_per_month: 35000,
          advance: 70000,
        })
      ).answer
    ).toContain('Advance/deposit is ₹70,000.');
  });
});

describe("[INB-038] a request for other listings is never answered with this one's status", () => {
  it('escalates "what all are available" instead of the sold regret', () => {
    const r = answerFromPropertyData(
      'what all are available',
      makeProp({ status: 'Sold' })
    );
    expect(r.answer).toBeNull();
    expect(r.intent).toBe('more_listings');
    expect(
      answerFromPropertyData('is this available', makeProp({ status: 'Sold' }))
        .intent
    ).toBe('availability');
  });
});
