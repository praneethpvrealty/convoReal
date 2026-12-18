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

export function selectedLandDocumentType(
  name: string,
  pickedOther: boolean
): string | null {
  return pickedOther ? OTHER_LAND_DOCUMENT_TYPE : landDocumentTypeOf(name);
}

export function customLandDocumentName(name: string): string {
  return PRESET_TYPES.has(name.trim()) ? '' : name;
}

export function landDocumentNameFromDraft(draft: string): string {
  return draft.trim() ? draft : OTHER_LAND_DOCUMENT_TYPE;
}

export function shiftPickedOther(
  picked: ReadonlyMap<number, string>,
  removedIdx: number
): Map<number, string> {
  const next = new Map<number, string>();
  for (const [idx, draft] of picked) {
    if (idx < removedIdx) next.set(idx, draft);
    else if (idx > removedIdx) next.set(idx - 1, draft);
  }
  return next;
}

export function landDocumentShowsArea(name: string, areaSqft: string): boolean {
  if (areaSqft.trim()) return true;
  const type = landDocumentTypeOf(name);
  return type === null || SKETCH_DOCUMENT_TYPES.has(type);
}

export function publicLandDocumentTypes(
  plans:
    | ReadonlyArray<{ floor?: string | null; image?: string | null }>
    | null
    | undefined
): string[] {
  if (!Array.isArray(plans)) return [];
  const present = new Set<string>();
  for (const plan of plans) {
    if (!plan?.image) continue;
    present.add(
      landDocumentTypeOf(plan.floor ?? '') ?? OTHER_LAND_DOCUMENT_TYPE
    );
  }
  return LAND_DOCUMENT_TYPES.filter((type) => present.has(type));
}
