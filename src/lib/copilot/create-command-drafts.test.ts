import { describe, expect, it } from 'vitest';
import type { ParsedContactDraft, ParsedPropertyDraft } from '@/lib/ai/gemini';
import {
  buildCreateCommandProposal,
  contactCreateDraft,
  listingCreateDraft,
  readCreateCommandPayload,
  missingFieldsReply,
  readMissingFieldsLead,
} from './create-command-drafts';

const listing = (overrides: Partial<ParsedPropertyDraft> = {}) =>
  ({
    title: '2 BHK Apartment in BTM Layout',
    price: null,
    location: 'BTM Layout, Bengaluru',
    type: 'Apartment',
    listing_type: 'Rent',
    rent_per_month: 35000,
    ...overrides,
  }) as ParsedPropertyDraft;

describe('create command drafts', () => {
  it('[CPL-016] prices a rental by its monthly rent and saves it unpublished', () => {
    const draft = listingCreateDraft(listing(), 'Add a 2 BHK in BTM for rent');
    expect(draft.kind).toBe('ready');
    if (draft.kind !== 'ready') return;
    expect(draft.payload.body).toMatchObject({
      listing_type: 'Rent',
      rent_per_month: 35000,
      price: 35000,
      status: 'Available',
      is_published: false,
    });
    expect(buildCreateCommandProposal('id-1', draft.payload)).toMatchObject({
      type: 'create_property',
      confirmLabel: 'Add listing',
      fields: expect.arrayContaining([{ label: 'Deal', value: 'Rent' }]),
    });
  });

  it('[CPL-016] lists what a listing still needs', () => {
    const draft = listingCreateDraft(
      listing({ type: null, location: null } as Partial<ParsedPropertyDraft>),
      'Add a flat'
    );
    expect(draft).toEqual({
      kind: 'missing',
      entity: 'property',
      missing: ['Location', 'Type'],
    });
  });

  it('[CPL-016] needs a name and a way to reach a contact', () => {
    expect(
      contactCreateDraft(
        { name: 'Ramesh' } as ParsedContactDraft,
        'Add contact Ramesh',
        '91'
      )
    ).toEqual({
      kind: 'missing',
      entity: 'contact',
      missing: ['Phone number'],
    });
    const ready = contactCreateDraft(
      { name: 'Priya', email: 'priya@example.com' } as ParsedContactDraft,
      'Add contact Priya priya@example.com',
      '91'
    );
    expect(ready.kind).toBe('ready');
  });

  it('[CPL-016] saves the parsed notes with the requirement in the one note the form keeps', () => {
    const draft = contactCreateDraft(
      {
        name: 'Priya',
        phone: '98450 12345',
        requirements: 'Wants a 2 BHK in Bellandur',
        notes: 'From Magicbricks',
      } as ParsedContactDraft,
      'Add lead Priya 98450 12345 from Magicbricks',
      '91'
    );
    expect(draft.kind).toBe('ready');
    if (draft.kind !== 'ready') return;
    expect(draft.payload.body.note_text).toBe(
      'Wants a 2 BHK in Bellandur\nFrom Magicbricks'
    );
    expect(draft.payload.body).not.toHaveProperty('notes');
  });

  it('[CPL-016] drops anything outside the form fields when a stored card is read back', () => {
    expect(
      readCreateCommandPayload({
        entity: 'contact',
        body: {
          name: 'Ramesh',
          phone: '+919845012345',
          account_id: 'account-2',
          user_id: 'user-2',
        },
        transcript: 'Add Ramesh',
      })
    ).toEqual({
      entity: 'contact',
      body: { name: 'Ramesh', phone: '+919845012345' },
      transcript: 'Add Ramesh',
    });
    expect(readCreateCommandPayload({ entity: 'deal', body: {} })).toBeNull();
  });
});

describe('the missing-details reply', () => {
  it('[CPL-058] gives its opening to a surface that takes the rest as a follow-up', () => {
    expect(
      readMissingFieldsLead(missingFieldsReply('contact', ['Phone number']))
    ).toBe('To add this contact I still need: Phone number.');
    expect(
      readMissingFieldsLead(
        missingFieldsReply('property', ['price or rent', 'location'])
      )
    ).toBe('To add this listing I still need: price or rent, location.');
    expect(
      readMissingFieldsLead('To add a contact, open Contacts.')
    ).toBeNull();
  });
});
