import { describe, expect, it } from 'vitest';
import { unitPreferencesFromRequirement } from './unit-preferences';
import {
  asksForInventory,
  asksAboutSharedListing,
  disputesSharedListing,
  asksListingAttribute,
  namedListingAttributes,
  carriesRequirementSignal,
  statesBudget,
  asksWhereListingIs,
  statesRequirementBrief,
  splitRequirementSections,
} from './requirement-signal';

describe('[INB-029] statesBudget', () => {
  it('reads every budget form the extraction can file', () => {
    for (const text of [
      'budget 2 cr',
      '₹2,00,00,000',
      'Rs 50 lakh max',
      'my budget is around 200',
      '2,50,00,000 is the max',
    ]) {
      expect(statesBudget(text)).toBe(true);
    }
  });

  it('reads no budget in a message without a figure', () => {
    for (const text of [
      'near Horamavu',
      'budget is flexible',
      '4 BHK house',
      'looking for a 4 BHK within the budget for a 4 BHK house',
      'budget for 3 bedrooms',
      'plot of 1,200 sqft',
    ]) {
      expect(statesBudget(text)).toBe(false);
    }
  });

  it('lets every budget form through the qualification gate', () => {
    for (const text of ['₹2,00,00,000', 'my budget is around 200']) {
      expect(carriesRequirementSignal(text)).toBe(true);
    }
  });
});

describe('[INB-032] a question about the listing in the thread is not a requirement', () => {
  it('reads the questions that used to be filed as requirements and answered with silence', () => {
    for (const text of [
      'Is it this pink house or house next to it ?',
      'Is this house 3 BHK?',
      'is the plot corner site',
      'Is it a villa or an apartment?',
      'Does this flat have parking?',
      'Is this still for sale',
      'Is this plot under contract?',
      'Is the house within walking distance of the metro?',
    ]) {
      expect(asksAboutSharedListing(text), text).toBe(true);
      expect(carriesRequirementSignal(text), text).toBe(false);
    }
  });

  it('keeps a question that states a budget, a size or an intent with the ladder', () => {
    for (const text of [
      'Do you have any villa under 2 Cr?',
      'Is this house within 1.5 cr budget?',
      'can I get a 30x40 site in this area?',
      'Which villa do you have in HSR',
      'Are there any 3 BHK flats you can show me?',
      'I am looking for a house like this one',
    ]) {
      expect(asksAboutSharedListing(text), text).toBe(false);
      expect(carriesRequirementSignal(text), text).toBe(true);
    }
  });

  it('leaves a plain requirement alone', () => {
    for (const text of [
      '4 BHK house',
      'Land , 1.5 to 2cr',
      'plot of 1,200 sqft',
    ]) {
      expect(asksAboutSharedListing(text), text).toBe(false);
      expect(carriesRequirementSignal(text), text).toBe(true);
    }
  });
});

describe('[INB-038] a message that only names a listing field is a question about the listing', () => {
  it('reads the attribute-only messages that fell to the ladder', () => {
    for (const text of [
      'Location road width',
      'Size in sft?',
      'Rent per month',
      'What is the price',
      'facing?',
      'Age of the building',
      'location and measurement pls',
    ]) {
      expect(asksListingAttribute(text), text).toBe(true);
      expect(asksAboutSharedListing(text), text).toBe(true);
      expect(carriesRequirementSignal(text), text).toBe(false);
    }
  });

  it('lists the fields a message names, in order', () => {
    expect(namedListingAttributes('Location, road width')).toEqual([
      'Location',
      'road width',
    ]);
    expect(namedListingAttributes('Price and possession')).toEqual([
      'Price',
      'possession',
    ]);
  });

  it('leaves a requirement, a figure and a sentence alone', () => {
    for (const text of [
      'Hsr layout 30x40 north and east facing only',
      'price 2.5 cr',
      'location near horamavu',
      'Rent',
      'I will check the location and come back',
      'size 2400 sqft',
    ]) {
      expect(asksListingAttribute(text), text).toBe(false);
    }
  });
});

describe('[CNV-011] a statement disputing the shared listing is about the listing, not a requirement', () => {
  it('reads the 24 October dispute and its siblings as about the listing', () => {
    for (const text of [
      "Based on the location you've sent, it doesn't seem to be a 30-50 plot",
      'The location you sent is wrong',
      'This is not the same plot as in the photo',
      "It doesn't look like a corner site",
      'The map pin you shared does not match the address',
      'The photo you sent looks different from the listing',
    ]) {
      expect(disputesSharedListing(text), text).toBe(true);
      expect(asksAboutSharedListing(text), text).toBe(true);
      expect(carriesRequirementSignal(text), text).toBe(false);
    }
  });

  it('keeps a ladder answer, a requirement and a budget with the ladder', () => {
    for (const text of [
      "It's a plot",
      'Buy',
      'Not Koramangala, it should be HSR',
      'This is not what I want, I am looking for a villa',
      'It does not seem worth 90 lakhs, my budget is 60 lakh',
      '30x40 plot in Suryanagar',
      "That's wrong, 30x40 corner site",
      "Isn't it a 30x40 plot? The photo looks different",
      "Sorry wrong number, this isn't for me",
      "No that's not right, I want it east facing",
      "This doesn't match my budget",
      "That doesn't look good",
      "It doesn't seem worth it",
      "The price doesn't match my budget",
      'These properties are not matching my requirement',
      "This area doesn't look good",
      'Those plots are different from what I asked',
      'This is not what I am looking for',
      'Something different from this, a bigger plot',
      'Sorry wrong number, I never enquired about this property',
    ]) {
      expect(disputesSharedListing(text), text).toBe(false);
    }
  });

  it('reads "plot number and block" as a question about the listing', () => {
    for (const text of [
      'Please share the plot number and block',
      'Plot number?',
      'Survey number and block pls',
    ]) {
      expect(asksListingAttribute(text), text).toBe(true);
      expect(carriesRequirementSignal(text), text).toBe(false);
    }
  });
});

const SECTIONED_BRIEF = `My requirement:
==============

COMMERCIAL:
Do u have any property, building or floor INSIDE Tech park in :
1. Outer ring road Tech parks, In between Marathalli and  Sarjapur road
2. Whitefield Tech parks.
3. Budget: Payment Flexibility (20cr-100 cr+).
4. This all property purchase will be registered on my name. Not interested in Investment.

RESIDENTIAL:
1. I need a land piece or plot, where concerned location, per sqft rate is high like 50k per sqft or higher. Example Indiranagar, Koramangala types location..

2. Any property (Flat or villa) , which is bigger in carpet area, not super built up area:
A. Flat: 6k dimension or above.
B. Villa: plot size 6k-8k minimum.

3. Budget: Payment Flexibility (10cr-100 cr+).

4. This all property purchase will be registered on my name. Not interested in Investment, Just Ready to move in.

5. Resale / New property:
- Individual stand alone residential Building/House. G+1 or Higher.
- Plot size : Flexible ; 1800 sqft to 10k+ sqft or Higher.`;

describe('[INB-045] statesRequirementBrief', () => {
  it('reads a brief under a requirement heading', () => {
    expect(statesRequirementBrief(SECTIONED_BRIEF)).toBe(true);
    expect(statesRequirementBrief('Requirement - 3 bhk in HSR')).toBe(true);
  });

  it('reads a list naming two of type, budget and size', () => {
    expect(
      statesRequirementBrief(
        '1. Villa in Sarjapur\n2. Budget 5 cr\n3. Ready to move'
      )
    ).toBe(true);
  });

  it('does not read chatter, a rejection or a one-facet list as a brief', () => {
    expect(statesRequirementBrief("don't like this 3 bhk one")).toBe(false);
    expect(
      statesRequirementBrief('Not interested.\nthis 3 bhk one is too costly')
    ).toBe(false);
    expect(statesRequirementBrief('1. Call me\n2. Send location')).toBe(false);
    expect(statesRequirementBrief('My requirement is simple, call me')).toBe(
      false
    );
  });
});

describe('[INB-045] splitRequirementSections', () => {
  it('splits the 26 October brief into its commercial and residential searches', () => {
    const [commercial, residential, ...rest] =
      splitRequirementSections(SECTIONED_BRIEF);
    expect(rest).toEqual([]);
    expect(commercial).toMatch(/^COMMERCIAL:/);
    expect(commercial).toContain('20cr-100 cr+');
    expect(commercial).not.toContain('RESIDENTIAL');
    expect(residential).toMatch(/^RESIDENTIAL:/);
    expect(residential).toContain('10cr-100 cr+');
  });

  it('carries a line stated before the first heading into every section', () => {
    expect(
      splitRequirementSections(
        'Only for rent in Whitefield, budget 1 lakh per month.\nCOMMERCIAL:\nOffice of 2000 sqft\nRESIDENTIAL:\n3 bhk flat'
      )
    ).toEqual([
      'Only for rent in Whitefield, budget 1 lakh per month.\nCOMMERCIAL:\nOffice of 2000 sqft',
      'Only for rent in Whitefield, budget 1 lakh per month.\nRESIDENTIAL:\n3 bhk flat',
    ]);
  });

  it('keeps a brief with one heading, or a section naming nothing, whole', () => {
    const one = 'Residential:\n3 bhk flat, 2 cr';
    expect(splitRequirementSections(one)).toEqual([one]);
    const empty =
      'Commercial:\nwill tell later\nResidential:\n3 bhk flat, 2 cr';
    expect(splitRequirementSections(empty)).toEqual([empty]);
  });
});

describe('[INB-048] asksWhereListingIs', () => {
  it.each([
    'Where in Whitefield..?',
    'Where in Whitefield?',
    'Where exactly in HSR?',
    'Where ?',
    'where is it located',
    'Which part of Whitefield?',
    'Ok, where in Sarjapur?',
    'Where is the villa?',
  ])('reads %s as a question about where the listing is', (text) => {
    expect(asksWhereListingIs(text)).toBe(true);
    expect(asksAboutSharedListing(text)).toBe(true);
  });

  it.each([
    'Whitefield',
    'Whitefield?',
    'Where can I find a 2 bhk under 80 lakh?',
    'Where do you have plots?',
    'Where in Whitefield do you have villas available for purchase?',
    'Where in Whitefield, 2400 sqft plot',
    'Which area is best for a villa?',
    'Where can I buy a villa?',
    'Where to buy plots in Whitefield',
    'Where can I get a 3 bhk?',
    'Where are 2 bhk flats available?',
    'Where are villas for rent?',
  ])('does not read %s as one', (text) => {
    expect(asksWhereListingIs(text)).toBe(false);
  });
});

describe('[INB-070] asksForInventory', () => {
  it('reads a question about what we hold of a kind', () => {
    for (const text of [
      'Any commercials available',
      'any plots available?',
      'Hi, do you have any flats for rent in HSR Layout',
      'Is there any commercial building for sale',
    ]) {
      expect(asksForInventory(text), text).toBe(true);
      expect(carriesRequirementSignal(text), text).toBe(true);
    }
  });

  it('leaves questions about the listing in the thread alone', () => {
    for (const text of [
      'Is this available?',
      'Available?',
      'Is any parking available',
      'any flats available in this building?',
      'Any update',
    ]) {
      expect(asksForInventory(text), text).toBe(false);
    }
  });
});

describe('[INB-070] a stated floor preference is a requirement', () => {
  it('reads a floor range given as a preference', () => {
    expect(carriesRequirementSignal('Floor preference 5-18')).toBe(true);
    expect(carriesRequirementSignal('Prefer 5th to 10th floor')).toBe(true);
    expect(
      unitPreferencesFromRequirement('Floor preference 5-18')
    ).toMatchObject({ floor_min: 5, floor_max: 18 });
  });

  it('does not read a floor question or a bare mention as one', () => {
    for (const text of [
      'Which floor?',
      'Is it on the 5th floor?',
      '5th floor?',
    ]) {
      expect(carriesRequirementSignal(text), text).toBe(false);
    }
  });
});
