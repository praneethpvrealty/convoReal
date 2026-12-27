interface Identified {
  id: string;
}

interface RankedRow<C extends Identified> {
  contact: C;
  score: number;
  sharedAt: string | null;
}

export interface PickerSections<C extends Identified> {
  selected: { contact: C; match?: Omit<RankedRow<C>, 'contact'> }[];
  suggestions: RankedRow<C>[];
  extra: RankedRow<C>[];
  recent: C[];
}

export function pickerSections<C extends Identified>(
  picked: C[],
  suggestions: RankedRow<C>[],
  extra: RankedRow<C>[],
  recent: C[]
): PickerSections<C> {
  const pickedIds = new Set(picked.map((c) => c.id));
  const ranked = new Map<string, RankedRow<C>>();
  for (const row of [...suggestions, ...extra]) {
    if (!ranked.has(row.contact.id)) ranked.set(row.contact.id, row);
  }
  return {
    selected: picked.map((contact) => {
      const row = ranked.get(contact.id);
      return row
        ? { contact, match: { score: row.score, sharedAt: row.sharedAt } }
        : { contact };
    }),
    suggestions: suggestions.filter((row) => !pickedIds.has(row.contact.id)),
    extra: extra.filter((row) => !pickedIds.has(row.contact.id)),
    recent: recent.filter((c) => !pickedIds.has(c.id)),
  };
}

export function isAlreadySent(
  sharedAt: string | null | undefined,
  picked: boolean
): boolean {
  return Boolean(sharedAt) && !picked;
}
