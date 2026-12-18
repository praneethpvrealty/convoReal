import { describe, expect, it } from 'vitest';

import {
  LAND_DOCUMENT_TYPES,
  customLandDocumentName,
  landDocumentShowsArea,
  landDocumentTypeOf,
  planMediaCopy,
} from './plan-media-copy';

describe('planMediaCopy', () => {
  it('uses floor terminology for built properties', () => {
    expect(planMediaCopy(false)).toMatchObject({
      heading: 'Floor Plans',
      addAction: 'Add Floor',
      nameLabel: 'Floor',
    });
  });

  it('uses document terminology for land', () => {
    expect(planMediaCopy(true)).toMatchObject({
      heading: 'Land Documents',
      addAction: 'Add Document',
      nameLabel: 'Document type',
      emptyText: 'No land documents yet.',
    });
  });
});

describe('[MED-004] land document types', () => {
  it('offers e-Khata, sale deed and sketch', () => {
    expect(LAND_DOCUMENT_TYPES).toEqual(
      expect.arrayContaining(['E-Khata', 'Sale Deed', 'Sketch', 'Other'])
    );
  });

  it('maps a stored name onto its chip', () => {
    expect(landDocumentTypeOf('')).toBeNull();
    expect(landDocumentTypeOf('Sale Deed')).toBe('Sale Deed');
    expect(landDocumentTypeOf('Other')).toBe('Other');
    expect(landDocumentTypeOf('Survey sketch')).toBe('Other');
  });

  it('keeps a legacy custom name editable under Other', () => {
    expect(customLandDocumentName('Survey sketch')).toBe('Survey sketch');
    expect(customLandDocumentName('Other')).toBe('');
    expect(customLandDocumentName('E-Khata')).toBe('');
  });

  it('shows area for sketches, untyped rows and filled-in areas only', () => {
    expect(landDocumentShowsArea('', '')).toBe(true);
    expect(landDocumentShowsArea('Tippan', '')).toBe(true);
    expect(landDocumentShowsArea('Sale Deed', '')).toBe(false);
    expect(landDocumentShowsArea('E-Khata', '2400')).toBe(true);
  });
});
