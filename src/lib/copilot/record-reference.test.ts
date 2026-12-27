import { describe, expect, it } from 'vitest';
import {
  namesNaturalChange,
  pickRecordReference,
  recordIntent,
  referenceSegment,
  referenceWords,
  scoreContactReferences,
  scorePropertyReferences,
  wordsMatch,
  type ContactReferenceRow,
  type PropertyReferenceRow,
} from './record-reference';

function property(
  id: string,
  overrides: Partial<PropertyReferenceRow>
): PropertyReferenceRow {
  return {
    id,
    property_code: null,
    title: null,
    location: null,
    sublocality: null,
    locality_canonical: null,
    city: 'Bangalore',
    project: null,
    type: null,
    bedrooms: null,
    tags: [],
    listing_type: 'Sale',
    status: 'Available',
    ...overrides,
  };
}

const BILEKAHALLI = property('p-bilekahalli', {
  property_code: 'PROP-1001',
  title: '2 BHK flat in Bilekahalli',
  sublocality: 'Bilekahalli',
  type: 'Flat/ Apartment',
  bedrooms: 2,
});
const BTM = property('p-btm', {
  property_code: 'PROP-1002',
  title: 'Independent house for sale',
  sublocality: 'BTM Layout',
  location: '16th Main, BTM Layout 2nd Stage, Bangalore',
  type: 'Residential House',
  bedrooms: 3,
});
const HSR_RESIDENTIAL = property('p-hsr-res', {
  property_code: 'PROP-1003',
  title: '3 BHK villa',
  sublocality: 'HSR Layout',
  type: 'Villa',
  bedrooms: 3,
});
const HSR_COMMERCIAL = property('p-hsr-com', {
  property_code: 'PROP-1004',
  title: 'Office space on 27th Main',
  sublocality: 'HSR Layout',
  type: 'Commercial Office Space',
});
const KORAMANGALA_TAGGED = property('p-kora-corner', {
  property_code: 'PROP-1005',
  title: 'Commercial building',
  sublocality: 'Koramangala',
  type: 'Commercial Building',
  tags: ['Sony corner'],
});
const KORAMANGALA_OTHER = property('p-kora-other', {
  property_code: 'PROP-1006',
  title: 'Shop near Sony signal',
  sublocality: 'Koramangala',
  type: 'Commercial Shop',
});
const ROWS = [
  BILEKAHALLI,
  BTM,
  HSR_RESIDENTIAL,
  HSR_COMMERCIAL,
  KORAMANGALA_TAGGED,
  KORAMANGALA_OTHER,
];

function pickProperty(message: string, rows = ROWS) {
  return pickRecordReference(scorePropertyReferences(message, rows));
}

describe('natural record references [CPL-014]', () => {
  it('finds a listing by its locality, even when the locality is misheard', () => {
    expect(
      pickProperty('Change the Bilekahalli property price to 85 lakh')
    ).toEqual(
      expect.objectContaining({
        kind: 'match',
        entity: expect.objectContaining({ id: 'p-bilekahalli' }),
      })
    );
    expect(
      pickProperty('Change the Bilekelahalli property price to 85 lakh')
    ).toEqual(
      expect.objectContaining({
        kind: 'match',
        entity: expect.objectContaining({ id: 'p-bilekahalli' }),
      })
    );
  });

  it('matches a multi-word locality by its distinctive word alone', () => {
    expect(pickProperty('BTM property is now sold')).toEqual(
      expect.objectContaining({
        kind: 'match',
        entity: expect.objectContaining({ id: 'p-btm' }),
      })
    );
  });

  it('uses residential, commercial and BHK qualifiers to separate listings in one locality', () => {
    expect(pickProperty('Mark the HSR residential property as sold')).toEqual(
      expect.objectContaining({
        kind: 'match',
        entity: expect.objectContaining({ id: 'p-hsr-res' }),
      })
    );
    expect(
      pickProperty('HSR commercial property rent is now 1.2 lakh')
    ).toEqual(
      expect.objectContaining({
        kind: 'match',
        entity: expect.objectContaining({ id: 'p-hsr-com' }),
      })
    );
    expect(pickProperty('Update the HSR 3 BHK price to 2.4 crore')).toEqual(
      expect.objectContaining({
        kind: 'match',
        entity: expect.objectContaining({ id: 'p-hsr-res' }),
      })
    );
  });

  it('offers choices when several listings match equally', () => {
    const result = pickProperty('Change the HSR property price to 2 crore');
    expect(result.kind).toBe('choices');
    if (result.kind !== 'choices') return;
    expect(result.choices.map((choice) => choice.id).sort()).toEqual([
      'p-hsr-com',
      'p-hsr-res',
    ]);
    expect(result.choices[0]).toEqual(
      expect.objectContaining({
        kind: 'property',
        subtitle: expect.any(String),
      })
    );
  });

  it('lets a tag act as a listing nickname', () => {
    expect(pickProperty('Sony corner price is now 6 crore')).toEqual(
      expect.objectContaining({
        kind: 'match',
        entity: expect.objectContaining({ id: 'p-kora-corner' }),
      })
    );
  });

  it('keeps a lone listing that a qualifier contradicts, so a type change still finds it', () => {
    expect(
      pickProperty('Change the BTM property type to commercial', [BTM])
    ).toEqual(
      expect.objectContaining({
        kind: 'match',
        entity: expect.objectContaining({ id: 'p-btm' }),
      })
    );
  });

  it('finds nothing when no listing shares a word with the message', () => {
    expect(
      pickProperty('Change the Whitefield property price to 1 crore')
    ).toEqual({ kind: 'none' });
  });

  it('ignores verbs, fields, amounts and generic place words', () => {
    expect(
      referenceWords('Please change the BTM 3BHK flat price to 90 lakh')
    ).toEqual(['btm']);
  });

  it('tolerates small spelling slips only on longer words', () => {
    expect(wordsMatch('bilekelahalli', 'bilekahalli')).toBe(true);
    expect(wordsMatch('ramesh', 'rajesh')).toBe(true);
    expect(wordsMatch('btm', 'bts')).toBe(false);
    expect(wordsMatch('hsr', 'hsr')).toBe(true);
  });

  it('finds a contact by spoken name and prefers the full name', () => {
    const contacts: ContactReferenceRow[] = [
      {
        id: 'c-ramesh-kumar',
        name: 'Ramesh Kumar',
        second_name: null,
        name_tag: 'Buyer HSR',
        classification: 'Buyer',
      },
      {
        id: 'c-ramesh-rao',
        name: 'Ramesh',
        second_name: 'Rao',
        name_tag: null,
        classification: 'Owner',
      },
    ];
    expect(
      pickRecordReference(
        scoreContactReferences("Change Ramesh Rao's email to r@x.in", contacts)
      )
    ).toEqual(
      expect.objectContaining({
        kind: 'match',
        entity: expect.objectContaining({ id: 'c-ramesh-rao' }),
      })
    );
    const both = pickRecordReference(
      scoreContactReferences("Change Ramesh's email to r@x.in", contacts)
    );
    expect(both.kind).toBe('choices');
    if (both.kind === 'choices') {
      expect(
        both.choices.every((choice) => !/\d{4}/.test(choice.subtitle))
      ).toBe(true);
    }
  });

  it('reads whether the message is about a listing or a contact', () => {
    expect(recordIntent('BTM property is now sold')).toBe('property');
    expect(recordIntent("Change Ramesh's email to r@x.in")).toBe('contact');
    expect(recordIntent('Mark Ramesh as buyer')).toBe('contact');
    expect(recordIntent('Fix the Ramesh record')).toBe('either');
  });

  it('only treats a message as a natural change when it names a field or a new state', () => {
    expect(namesNaturalChange('Change the BTM property price to 90 lakh')).toBe(
      true
    );
    expect(namesNaturalChange('Mark the HSR villa as sold')).toBe(true);
    expect(namesNaturalChange('Make a flyer for the BTM property')).toBe(false);
    expect(namesNaturalChange('Change my email address')).toBe(false);
  });

  it('reads qualifiers and record words only from the part before the new value', () => {
    const twoBhk = property('p-hsr-2', {
      title: '2 BHK flat',
      sublocality: 'HSR Layout',
      type: 'Flat/ Apartment',
      bedrooms: 2,
    });
    const threeBhk = property('p-hsr-3', {
      title: '3 BHK flat',
      sublocality: 'HSR Layout',
      type: 'Flat/ Apartment',
      bedrooms: 3,
    });
    expect(
      pickProperty('Change the HSR property bedrooms to 3 BHK', [
        twoBhk,
        threeBhk,
      ]).kind
    ).toBe('choices');
    expect(
      pickProperty('Change the BTM property location to HSR Layout', [
        BTM,
        HSR_RESIDENTIAL,
      ])
    ).toEqual(
      expect.objectContaining({
        kind: 'match',
        entity: expect.objectContaining({ id: 'p-btm' }),
      })
    );
  });

  it('never makes a card from a listing the qualifiers ruled out', () => {
    const result = pickProperty(
      'Change the 3 BHK Bilekahalli villa price to 2 crore',
      [BILEKAHALLI]
    );
    expect(result).toEqual({
      kind: 'choices',
      choices: [expect.objectContaining({ id: 'p-bilekahalli' })],
      total: 1,
    });
  });

  it('keeps a contact edit on the contact when the new note mentions a listing', () => {
    expect(
      recordIntent(
        'Update contact Ramesh notes to interested in a villa in HSR'
      )
    ).toBe('contact');
    expect(recordIntent("Change Ramesh's name to Suresh")).toBe('contact');
    expect(recordIntent('Change the BTM property name to Lake view')).toBe(
      'property'
    );
    const contacts: ContactReferenceRow[] = [
      {
        id: 'c-ramesh',
        name: 'Ramesh',
        second_name: null,
        name_tag: null,
        classification: 'Buyer',
      },
      {
        id: 'c-suresh',
        name: 'Suresh',
        second_name: null,
        name_tag: null,
        classification: 'Owner',
      },
    ];
    expect(
      pickRecordReference(
        scoreContactReferences("Change Ramesh's name to Suresh", contacts)
      )
    ).toEqual(
      expect.objectContaining({
        kind: 'match',
        entity: expect.objectContaining({ id: 'c-ramesh' }),
      })
    );
  });

  it('recognises every editable field as a natural change', () => {
    for (const message of [
      "Change Ramesh's name to Suresh",
      'Change the BTM property type to commercial',
      'Set the HSR villa location to 27th Main',
      'Change the Sony corner city to Bengaluru',
      "Ramesh's budget is now 2 crore",
    ]) {
      expect(namesNaturalChange(message)).toBe(true);
    }
    expect(namesNaturalChange('Change my name')).toBe(false);
  });
});

describe('contact areas wording [CPL-015]', () => {
  it('[CPL-015] looks up the contact named after "to" or "from" in an area edit', () => {
    expect(
      referenceWords(referenceSegment("Add BTM Layout to Suresh's areas"))
    ).toEqual(['suresh']);
    expect(
      referenceWords(referenceSegment("Remove HSR from Suresh's areas"))
    ).toEqual(['suresh']);
    expect(recordIntent("Add BTM Layout to Suresh's areas")).toBe('contact');
  });
});
