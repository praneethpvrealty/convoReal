import { describe, expect, it } from 'vitest';

import {
  LAND_DOCUMENT_TYPES,
  customLandDocumentName,
  landDocumentNameFromDraft,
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
    expect(selectedLandDocumentType('Sale Deed', false)).toBe('Sale Deed');
  });

  it('stores the typed draft as the name, or Other while it is blank', () => {
    expect(landDocumentNameFromDraft('Other plan')).toBe('Other plan');
    expect(landDocumentNameFromDraft('Other')).toBe('Other');
    expect(landDocumentNameFromDraft('')).toBe('Other');
    expect(landDocumentNameFromDraft('  ')).toBe('Other');
  });

  it('shifts picked-Other drafts when a row above is removed', () => {
    const picked = new Map([
      [0, 'a'],
      [2, 'b'],
      [3, 'c'],
    ]);
    expect([...shiftPickedOther(picked, 2)]).toEqual([
      [0, 'a'],
      [2, 'c'],
    ]);
  });

  it('shows area for sketches, untyped rows and filled-in areas only', () => {
    expect(landDocumentShowsArea('', '')).toBe(true);
    expect(landDocumentShowsArea('Tippan', '')).toBe(true);
    expect(landDocumentShowsArea('Sale Deed', '')).toBe(false);
    expect(landDocumentShowsArea('E-Khata', '2400')).toBe(true);
  });
});
