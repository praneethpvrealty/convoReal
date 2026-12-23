import { beforeEach, describe, expect, it, vi } from 'vitest';

const { generate } = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock('@/lib/ai/gemini', async (original) => ({
  ...(await original<typeof import('@/lib/ai/gemini')>()),
  generateJsonFromParts: generate,
}));

import type { ParsedPropertyDraft } from '@/lib/ai/gemini';
import {
  addPhotoToDraft,
  classifyDraftPhoto,
  fillDraftFromPhoto,
  isPhotoMimeType,
  isPrivatePhotoKind,
  photoReadTarget,
  photosAddedHeader,
  readLegalDocumentPhoto,
  sanitiseLegalDocument,
} from './draft-photo-reading';

const deed = {
  page_text:
    'site Bearing No: 42 measuring 2,400 sft. in GREEN MEADOWS, comprised in Schedule B measuring 2,14,641 square feet',
  site_number: '42',
  type: 'Residential Land/ Plot',
  project: 'GREEN MEADOWS',
  location: 'Sample village, Sample Taluk',
  sublocality: 'Sample village',
  city: 'Bengaluru',
  land_area: 2400,
  land_area_unit: 'Sq.Ft.',
  price: 3339000,
  owner_name: 'A Person',
};

const draft = (over: Partial<ParsedPropertyDraft> = {}) =>
  ({ images: [], listing_type: 'Sale', ...over }) as ParsedPropertyDraft;

beforeEach(() => generate.mockReset());

describe('[INB-066] reading a photo of a property record', () => {
  it('fills an open rate-only draft and prices it from the rate, not the deed', async () => {
    generate.mockResolvedValue(JSON.stringify(deed));
    const details = await readLegalDocumentPhoto(
      new Uint8Array([1]),
      'image/jpeg'
    );
    const filled = addPhotoToDraft(draft({ price_per_sqft: 16500 }), {
      image: null,
      document: 'https://files.example/deed.jpeg',
      details,
      caption: null,
    });
    expect(filled).toMatchObject({
      title: 'Residential Plot No. 42 in GREEN MEADOWS',
      location: 'Sample village, Sample Taluk',
      land_area: 2400,
      price: 2400 * 16500,
      images: [],
      documents: ['https://files.example/deed.jpeg'],
    });
  });

  it('never returns a price or a person from the record', () => {
    const details = sanitiseLegalDocument(deed);
    expect(details).not.toHaveProperty('price');
    expect(details).not.toHaveProperty('owner_name');
  });

  it('drops an area, site number or project the page text does not show', () => {
    const details = sanitiseLegalDocument({
      ...deed,
      page_text: 'site No [illegible] measuring [illegible]',
    });
    expect(details.land_area).toBeUndefined();
    expect(details.project).toBeUndefined();
    expect(details.title).toBe('Residential Plot in Sample village');
  });

  it('keeps what the lister already typed', () => {
    const filled = fillDraftFromPhoto(
      draft({
        title: 'My plot',
        location: 'Hebbal',
        land_area: 1200,
        land_area_unit: 'Sq.Ft.',
        price: 9000000,
      }),
      { ...sanitiseLegalDocument(deed), price: 5, price_per_sqft: 6 }
    );
    expect(filled).toMatchObject({
      title: 'My plot',
      location: 'Hebbal',
      land_area: 1200,
      price: 9000000,
    });
    expect(filled.price_per_sqft).not.toBe(6);
  });

  it('takes a rate typed as the photo caption', () => {
    const filled = fillDraftFromPhoto(
      draft(),
      sanitiseLegalDocument(deed),
      '16.5k per sqft'
    );
    expect(filled.price).toBe(2400 * 16500);
  });
});

describe('[INB-066] sorting a photo', () => {
  it('asks again once, then treats an unsorted photo as private', async () => {
    generate.mockResolvedValue('{"kind":"unsure"}');
    const kind = await classifyDraftPhoto(new Uint8Array([1]), 'image/jpeg');
    expect(generate).toHaveBeenCalledTimes(2);
    expect(kind).toBeNull();
    expect(isPrivatePhotoKind(kind)).toBe(true);
  });

  it('sorts on the lite model', async () => {
    generate.mockResolvedValue('{"kind":"property_photo"}');
    await expect(
      classifyDraftPhoto(new Uint8Array([1]), 'image/jpeg')
    ).resolves.toBe('property_photo');
    expect(generate.mock.calls[0][2]).toMatchObject({ tier: 'lite' });
    expect(isPrivatePhotoKind('property_photo')).toBe(false);
  });

  it('spends a full read only on records and adverts', () => {
    expect(photoReadTarget('legal_document', null)).toBe('legal');
    expect(photoReadTarget('listing_details', null)).toBe('listing');
    expect(photoReadTarget('property_photo', null)).toBeNull();
    expect(photoReadTarget('identity_document', null)).toBeNull();
    expect(photoReadTarget('other', null)).toBeNull();
    expect(
      photoReadTarget(null, '3 BHK flat for sale, 1500 sqft, 95 lakhs')
    ).toBeNull();
  });

  it('accepts a picture sent as a file, not a PDF', () => {
    expect(isPhotoMimeType('image/jpeg')).toBe(true);
    expect(isPhotoMimeType('application/pdf')).toBe(false);
  });
});

describe('[INB-066] the card header', () => {
  it('counts photos and private documents apart', () => {
    expect(photosAddedHeader({ images: ['a'], documents: [] })).toBe(
      '📸 *Photos added successfully!* Total photos attached: *1*.'
    );
    const mixed = photosAddedHeader({ images: ['a'], documents: ['b', 'c'] });
    expect(mixed).toContain('Total photos attached: *1*');
    expect(mixed).toContain('Documents attached: *2*');
    expect(mixed).toContain('ordinary property photo, send it again');
  });
});
