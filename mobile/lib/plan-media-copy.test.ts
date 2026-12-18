import { describe, expect, it } from 'vitest';

import {
  LAND_DOCUMENT_TYPES,
  customLandDocumentName,
  landDocumentShowsArea,
  landDocumentTypeOf,
  planMediaCopy,
  selectedLandDocumentType,
  shiftPickedOther,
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

  it('keeps Other selected while a custom name passes through a preset label', () => {
    for (const typed of ['S', 'Sketch', 'Sketch of plot', 'Other', ' ']) {
      expect(selectedLandDocumentType(typed, true)).toBe('Other');
    }
    expect(customLandDocumentName('Sketch', true)).toBe('Sketch');
    expect(customLandDocumentName('Other plan', true)).toBe('Other plan');
    expect(customLandDocumentName(' ', true)).toBe(' ');
    expect(customLandDocumentName('Other', true)).toBe('');
    expect(selectedLandDocumentType('Sale Deed', false)).toBe('Sale Deed');
  });

  it('shifts picked-Other rows when a row above is removed', () => {
    expect([...shiftPickedOther(new Set([0, 2, 3]), 2)]).toEqual([0, 2]);
  });

  it('shows area for sketches, untyped rows and filled-in areas only', () => {
    expect(landDocumentShowsArea('', '')).toBe(true);
    expect(landDocumentShowsArea('Tippan', '')).toBe(true);
    expect(landDocumentShowsArea('Sale Deed', '')).toBe(false);
    expect(landDocumentShowsArea('E-Khata', '2400')).toBe(true);
  });
});
