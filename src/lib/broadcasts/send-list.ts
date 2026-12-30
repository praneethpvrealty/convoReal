// ============================================================
// The people behind a broadcast audience, opened by name so the agent
// can take someone off or add someone before sending. Editing turns
// the audience into a hand-picked contacts audience; the opt-in switch,
// the WhatsApp limit and the skipped tags stay in force, so anyone they leave out is
// marked rather than dropped.
//
// Dependency-free on purpose: the mobile composer imports it through
// `@shared/`.
// ============================================================

export const MAX_SEND_LIST = 1000;

export type SendListSkip = 'not_opted_in' | 'skipped_tag' | 'marketing_limit';

export const SEND_LIST_SKIP_LABELS: Record<SendListSkip, string> = {
  not_opted_in: 'Not opted in',
  skipped_tag: 'Skipped by tag',
  marketing_limit: 'Under WhatsApp limit',
};

export interface SendListPerson {
  id: string;
  name: string | null;
  name_tag: string | null;
  phone: string | null;
  skip: SendListSkip | null;
}

export interface SendList {
  people: SendListPerson[];
  /** Hand-picked contacts no broadcast can reach. */
  leftOut: number;
}

export interface SendListEdits {
  added: SendListPerson[];
  removedIds: string[];
}

export const NO_SEND_LIST_EDITS: SendListEdits = { added: [], removedIds: [] };

export function sendListPeople(
  loaded: SendListPerson[],
  edits: SendListEdits
): SendListPerson[] {
  const known = new Set(loaded.map((person) => person.id));
  return [...edits.added.filter((person) => !known.has(person.id)), ...loaded];
}

export function toggleSendListPerson(
  edits: SendListEdits,
  id: string
): SendListEdits {
  return {
    ...edits,
    removedIds: edits.removedIds.includes(id)
      ? edits.removedIds.filter((removed) => removed !== id)
      : [...edits.removedIds, id],
  };
}

/** Splits picked contacts into those already here and those to look up. */
export function splitSendListPicks(
  people: SendListPerson[],
  pickedIds: string[]
): { listed: SendListPerson[]; newIds: string[] } {
  const byId = new Map(people.map((person) => [person.id, person]));
  return {
    listed: pickedIds.flatMap((id) => byId.get(id) ?? []),
    newIds: pickedIds.filter((id) => !byId.has(id)),
  };
}

/** Adding someone already on the list puts them back if they were taken off. */
export function addSendListPeople(
  edits: SendListEdits,
  people: SendListPerson[]
): SendListEdits {
  const incoming = new Set(people.map((person) => person.id));
  return {
    added: [
      ...people,
      ...edits.added.filter((person) => !incoming.has(person.id)),
    ],
    removedIds: edits.removedIds.filter((id) => !incoming.has(id)),
  };
}

export interface SendListSummary {
  ids: string[];
  receiving: number;
  changed: boolean;
}

export function sendListSummary(
  loaded: SendListPerson[],
  edits: SendListEdits
): SendListSummary {
  const removed = new Set(edits.removedIds);
  const kept = sendListPeople(loaded, edits).filter(
    (person) => !removed.has(person.id)
  );
  const loadedIds = new Set(loaded.map((person) => person.id));
  return {
    ids: kept.map((person) => person.id),
    receiving: kept.filter((person) => person.skip === null).length,
    changed:
      kept.length !== loaded.length ||
      kept.some((person) => !loadedIds.has(person.id)),
  };
}

export function canUseSendList(summary: SendListSummary): boolean {
  return summary.ids.length > 0 && summary.ids.length <= MAX_SEND_LIST;
}

export function filterSendList(
  people: SendListPerson[],
  query: string
): SendListPerson[] {
  const needle = query.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!needle) return people;
  const digits = needle.replace(/\D/g, '');
  return people.filter(
    (person) =>
      (person.name ?? '').toLowerCase().includes(needle) ||
      (person.name_tag ?? '').toLowerCase().includes(needle) ||
      (digits.length >= 3 &&
        (person.phone ?? '').replace(/\D/g, '').includes(digits))
  );
}

function peopleLabel(count: number): string {
  return `${count.toLocaleString('en-IN')} ${count === 1 ? 'person' : 'people'}`;
}

export function sendListCountLabel(summary: SendListSummary): string {
  const total = summary.ids.length;
  return summary.receiving === total
    ? `${peopleLabel(total)} on the list`
    : `${peopleLabel(total)} on the list, ${summary.receiving.toLocaleString('en-IN')} will get it`;
}

export function sendListLeftOutNote(count: number): string | null {
  if (count <= 0) return null;
  return `${peopleLabel(count)} can’t get broadcasts and ${count === 1 ? 'is' : 'are'} not listed. They may have no WhatsApp number, have opted out, be archived or be marked Do not contact.`;
}

export function sendListSaveLabel(summary: SendListSummary): string {
  if (summary.ids.length === 0) return 'Keep at least one person';
  if (summary.ids.length > MAX_SEND_LIST) {
    return `Take off ${peopleLabel(summary.ids.length - MAX_SEND_LIST)} to use this list`;
  }
  return summary.changed ? `Use this list (${summary.ids.length})` : 'Done';
}
