export interface PlanMediaCopy {
  heading: string;
  itemLabel: string;
  addAction: string;
  nameLabel: string;
  namePlaceholder: string;
  notesPlaceholder: string;
  emptyText: string;
  uploadLabel: string;
}

const FLOOR_COPY: PlanMediaCopy = {
  heading: 'Floor Plans',
  itemLabel: 'Floor',
  addAction: 'Add Floor',
  nameLabel: 'Floor',
  namePlaceholder: 'e.g. Ground Floor',
  notesPlaceholder: 'e.g. 3 BHK + pooja room',
  emptyText: 'No floor plans yet.',
  uploadLabel: 'Plan',
};

const LAND_COPY: PlanMediaCopy = {
  heading: 'Land Documents',
  itemLabel: 'Document',
  addAction: 'Add Document',
  nameLabel: 'Document type',
  namePlaceholder: 'Name this document',
  notesPlaceholder: 'e.g. Survey no., boundaries or document details',
  emptyText: 'No land documents yet.',
  uploadLabel: 'Document',
};

export function planMediaCopy(isLand: boolean): PlanMediaCopy {
  return isLand ? LAND_COPY : FLOOR_COPY;
}

export const LAND_DOCUMENT_TYPES = [
  'E-Khata',
  'Sale Deed',
  'Sketch',
  'Tippan',
  'Layout Plan',
  'RTC / Pahani',
  'Encumbrance Certificate',
  'Mutation',
  'Conversion Order',
  'Other',
] as const;

export const OTHER_LAND_DOCUMENT_TYPE = 'Other';

const SKETCH_DOCUMENT_TYPES = new Set(['Sketch', 'Tippan', 'Layout Plan']);

const PRESET_TYPES = new Set<string>(LAND_DOCUMENT_TYPES);

export function landDocumentTypeOf(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  return PRESET_TYPES.has(trimmed) ? trimmed : OTHER_LAND_DOCUMENT_TYPE;
}

export function customLandDocumentName(name: string): string {
  const trimmed = name.trim();
  if (trimmed === OTHER_LAND_DOCUMENT_TYPE || PRESET_TYPES.has(trimmed)) {
    return '';
  }
  return name;
}

export function landDocumentShowsArea(name: string, areaSqft: string): boolean {
  if (areaSqft.trim()) return true;
  const type = landDocumentTypeOf(name);
  return type === null || SKETCH_DOCUMENT_TYPES.has(type);
}
