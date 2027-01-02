import { describe, expect, it } from 'vitest';

import type { ParsedPropertyDraft } from '@/lib/ai/gemini';
import {
  askSellerQuestion,
  carriesPropertyDetails,
  completeSellerDraft,
  newSellerDraft,
  nextSellerQuestion,
  advertisesProperty,
  offersAnotherProperty,
  offersPropertyToSell,
  readSellerAnswer,
  readSellerName,
  sellerContactUpdate,
  sellerIntakeIntro,
  sellerQuestionText,
} from './seller-intake';

function draft(
  fields: Partial<ParsedPropertyDraft> = {},
  name: string | null = 'Ramesh'
): ParsedPropertyDraft {
  return {
    ...newSellerDraft({}),
    seller_intake: { name, asked: null, name_asks: 0, size_asked: false },
    ...fields,
  };
}

describe('[INB-076] a message offering a property is told apart from a buyer', () => {
  it.each([
    'I want to sell my land',
    'Hi, I want to sell my property',
    'Hi, I want to list my property for sale',
    'List My Property',
    'list my property',
    'sell my house in HSR',
    'Sell property',
    'Looking to sell a 30x40 site in Yelahanka',
    'I want to sell',
    'I am looking to sell 2 acres of agricultural land',
    'I have a plot for sale in Devanahalli',
    'We have a commercial building for sale on Hosur road, 12 cr',
    'I want to rent out my flat',
    'I have a 2 BHK flat to rent out',
    'My house is for sale',
    'Can you sell my property?',
    'I’m looking to sell my villa',
  ])('offers: %s', (text) => {
    expect(offersPropertyToSell(text)).toBe(true);
  });

  it.each([
    'Hi',
    '',
    null,
    'Do you have plots for sale?',
    'Any flats for sale in HSR?',
    'Is this property for sale?',
    'Is the owner looking to sell this villa?',
    'I want to buy a plot for sale in Devanahalli',
    'I have a requirement for a plot for sale',
    'I have seen your plot for sale in Hoskote',
    'I have a budget of 2 cr for a villa for sale',
    "I don't want to sell my land now",
    'We are no longer selling our house',
    'Send me the list of properties',
    'Looking for 3 BHK flat for rent',
    'I want to sell my flat and buy a villa',
    'Plot for sale, 30x40, HSR, 1.5 cr. Contact Ravi',
  ])('does not offer: %s', (text) => {
    expect(offersPropertyToSell(text)).toBe(false);
  });

  it.each([
    ['Plot for sale, 30x40, HSR, 1.5 cr. Contact Ravi', true],
    ['Selling 3 BHK flat in Whitefield 1.2 cr', true],
    ['Plot for sale under 50 lakhs', false],
    ['Show me plots for sale in HSR 30x40', false],
    ['3 BHK flat for sale available?', false],
    ['Plot for sale', false],
  ])('reads an advert at the menu: %s', (text, expected) => {
    expect(advertisesProperty(text)).toBe(expected);
  });

  it('takes an existing owner as offering a new listing only when they say so', () => {
    expect(offersAnotherProperty('I want to sell my land')).toBe(false);
    expect(offersAnotherProperty('I want to sell another plot')).toBe(true);
    expect(offersAnotherProperty('List my property')).toBe(true);
  });

  it('knows a bare offer from one that carries details', () => {
    expect(carriesPropertyDetails('Hi, I want to sell my property')).toBe(
      false
    );
    expect(carriesPropertyDetails('List My Property')).toBe(false);
    expect(carriesPropertyDetails('I want to sell my land')).toBe(true);
    expect(carriesPropertyDetails('sell my house in HSR')).toBe(true);
  });
});

describe('[INB-077] the seller is asked for what is missing, one thing at a time', () => {
  it('asks name, kind, location, price and size in that order', () => {
    expect(nextSellerQuestion(draft({}, null))).toBe('name');
    expect(nextSellerQuestion(draft())).toBe('type');
    expect(nextSellerQuestion(draft({ type: 'Villa' }))).toBe('location');
    expect(nextSellerQuestion(draft({ type: 'Villa', location: 'HSR' }))).toBe(
      'price'
    );
    expect(
      nextSellerQuestion(
        draft({ type: 'Villa', location: 'HSR', price: 2_00_00_000 })
      )
    ).toBe('size');
    expect(
      nextSellerQuestion(
        draft({
          type: 'Villa',
          location: 'HSR',
          price: 2_00_00_000,
          area_sqft: 2400,
        })
      )
    ).toBeNull();
  });

  it('asks the size before the price when only a rate was given', () => {
    expect(
      nextSellerQuestion(
        draft({
          type: 'Residential Land/ Plot',
          location: 'HSR',
          price_per_sqft: 9000,
        })
      )
    ).toBe('size');
  });

  it('asks a landlord for the rent', () => {
    const rental = draft({
      type: 'Villa',
      location: 'HSR',
      listing_type: 'Rent',
    });
    expect(nextSellerQuestion(rental)).toBe('price');
    expect(sellerQuestionText('price', rental)).toContain('monthly rent');
  });

  it('asks nothing of a draft that was not started as a seller intake', () => {
    expect(
      nextSellerQuestion({ images: [] } as unknown as ParsedPropertyDraft)
    ).toBeNull();
  });

  it('does not ask a contact already filed in the book for their name', () => {
    expect(
      nextSellerQuestion(
        newSellerDraft({ name: 'Asha Rao', classification: 'Agent' })
      )
    ).toBe('type');
    expect(
      nextSellerQuestion(
        newSellerDraft({ name: '~asha🏡', classification: 'Others' })
      )
    ).toBe('name');
  });

  it('opens with the name question unless the name or the details are known', () => {
    const unknown = newSellerDraft({});
    expect(sellerIntakeIntro('Welcome', unknown)).toContain(
      'may I have your name?'
    );
    expect(unknown.seller_intake?.name_asks).toBe(1);
    expect(sellerIntakeIntro('Welcome', newSellerDraft({}, true))).toBe(
      'Welcome'
    );
    expect(sellerIntakeIntro('Welcome', draft())).toBe('Welcome');
    expect(sellerIntakeIntro(null, draft())).toContain('List Your Property');
  });

  it.each([
    ['Ramesh', 'Ramesh'],
    ['My name is Asha Rao', 'Asha Rao'],
    ['Hi, I am K. S. Narasimha Rao.', 'K. S. Narasimha Rao'],
    ['ರಮೇಶ್', 'ರಮೇಶ್'],
    ['30x40 plot in HSR', null],
    ['Plot in Whitefield', null],
    ['yes', null],
    ['call me later', null],
    ['1.5 cr', null],
  ])('reads the name in %s', (text, expected) => {
    expect(readSellerName(text)).toBe(expected);
  });

  it('keeps the name without asking the model to read it', () => {
    const answer = readSellerAnswer(
      askSellerQuestion(draft({}, null)),
      'My name is Ramesh'
    );
    expect(answer.request).toBeNull();
    expect(answer.draft.seller_intake?.name).toBe('Ramesh');
  });

  it('reads details sent in place of a name, and stops asking after three tries', () => {
    let current = draft({}, null);
    for (let i = 0; i < 3; i++) {
      const asked = askSellerQuestion(current);
      expect(asked.seller_intake?.asked).toBe('name');
      const answer = readSellerAnswer(asked, '30x40 plot in HSR for 1.5 cr');
      expect(answer.request).toBe('30x40 plot in HSR for 1.5 cr');
      current = answer.draft;
    }
    expect(nextSellerQuestion(current)).toBe('type');
  });

  it('says which question a short answer belongs to', () => {
    const asked = askSellerQuestion(draft({ type: 'Villa', location: 'HSR' }));
    expect(readSellerAnswer(asked, '1.5 cr').request).toBe(
      'expected price: 1.5 cr'
    );
    const rental = draft({
      type: 'Villa',
      location: 'HSR',
      listing_type: 'Rent',
    });
    expect(readSellerAnswer(askSellerQuestion(rental), '45000').request).toBe(
      'monthly rent: 45000'
    );
  });

  it('never asks for the size twice, and takes skip for an answer', () => {
    const asked = askSellerQuestion(
      draft({ type: 'Villa', location: 'HSR', price: 1 })
    );
    const skipped = readSellerAnswer(asked, 'skip');
    expect(skipped.request).toBeNull();
    expect(nextSellerQuestion(skipped.draft)).toBeNull();
    const vague = readSellerAnswer(asked, 'will measure and tell');
    expect(vague.request).toBe('size: will measure and tell');
    expect(nextSellerQuestion(vague.draft)).toBeNull();
  });

  it('counts a question each time it is sent, whatever the seller sends back', () => {
    let current = draft({}, null);
    const sent = Array.from({ length: 4 }, () => {
      current = askSellerQuestion(current);
      return current.seller_intake?.asked;
    });
    expect(sent).toEqual(['name', 'name', 'name', 'type']);

    const sized = askSellerQuestion(
      draft({ type: 'Villa', location: 'HSR', price: 1 })
    );
    expect(sized.seller_intake?.asked).toBe('size');
    expect(askSellerQuestion(sized).seller_intake?.asked).toBeNull();
  });

  it('still takes the name after the last time it was asked', () => {
    const last = askSellerQuestion(
      askSellerQuestion(askSellerQuestion(draft({}, null)))
    );
    expect(readSellerAnswer(last, 'Ramesh').draft.seller_intake?.name).toBe(
      'Ramesh'
    );
  });

  it('writes the title the seller was never asked for', () => {
    const done = completeSellerDraft(
      draft({
        type: 'Flat/ Apartment',
        bedrooms: 3,
        location: 'HSR Layout, Bangalore',
      }),
      draft().seller_intake
    );
    expect(done.title).toBe('3 BHK Flat for sale in HSR Layout');
    expect(
      completeSellerDraft(
        draft({ title: 'Own title', type: 'Villa', location: 'HSR' }),
        draft().seller_intake
      ).title
    ).toBe('Own title');
  });

  it('leaves a draft without seller intake untouched', () => {
    const plain = { images: [] } as unknown as ParsedPropertyDraft;
    expect(completeSellerDraft(plain, undefined)).toBe(plain);
  });
});

describe('[INB-078] the seller is saved as an owner', () => {
  it('never takes a name read from a forwarded listing for the sender', () => {
    const forwarded = completeSellerDraft(
      draft({ owner_contact_name: 'Ramesh' }, null),
      draft({}, null).seller_intake
    );
    expect(forwarded.seller_intake?.name).toBeNull();
    expect(nextSellerQuestion(forwarded)).toBe('name');
  });

  it('files an unclassified contact as an owner under the name they gave', () => {
    expect(
      sellerContactUpdate({ name: '~r🏡', classification: 'Others' }, 'Ramesh')
    ).toEqual({ classification: 'Owner', name: 'Ramesh' });
    expect(sellerContactUpdate({ name: 'Ramesh' }, null)).toEqual({
      classification: 'Owner',
    });
  });

  it('keeps a buyer a buyer too, and the name the team saved', () => {
    expect(
      sellerContactUpdate({ name: 'Asha', classification: 'Buyer' }, 'Asha Rao')
    ).toEqual({ classification: 'Owner & Buyer' });
  });

  it.each(['Agent', 'Owner', 'Seller', 'Developer', 'Owner & Buyer'])(
    'leaves a contact filed as %s alone',
    (classification) => {
      expect(
        sellerContactUpdate({ name: 'X', classification }, 'Y')
      ).toBeNull();
    }
  );
});
