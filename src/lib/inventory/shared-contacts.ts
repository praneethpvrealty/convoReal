import { lastSharedAt } from './recent-share';

export interface SharedContact {
  contactId: string;
  name: string | null;
  phone: string | null;
  classification: string | null;
  nameTag: string | null;
  firstChannel: string | null;
  firstSharedAt: string | null;
  sharedAt: string | null;
}

export interface SharedContactRecord {
  id: string;
  name: string | null;
  phone: string | null;
  classification: string | null;
  name_tag: string | null;
  is_merged: boolean | null;
  merged_into_id: string | null;
}

export interface SharedContactRow {
  channel: string | null;
  created_at: string | null;
  last_shared_at: string | null;
  contact: SharedContactRecord | null;
}

export function mergedIntoIds(rows: SharedContactRow[]): string[] {
  return [
    ...new Set(
      rows.flatMap(({ contact }) =>
        contact?.is_merged && contact.merged_into_id
          ? [contact.merged_into_id]
          : []
      )
    ),
  ];
}

/** One entry per person, newest share first. A share made to a contact
 *  since merged away belongs to the contact that was kept; a contact the
 *  caller could not read arrives as null and is left out. */
export function toSharedContacts(
  rows: SharedContactRow[],
  kept: SharedContactRecord[] = []
): SharedContact[] {
  const keptById = new Map(kept.map((contact) => [contact.id, contact]));
  const byContact = new Map<string, SharedContact>();
  for (const row of rows) {
    const contact =
      row.contact?.is_merged && row.contact.merged_into_id
        ? keptById.get(row.contact.merged_into_id)
        : row.contact;
    if (!contact) continue;
    const entry: SharedContact = {
      contactId: contact.id,
      name: contact.name,
      phone: contact.phone,
      classification: contact.classification,
      nameTag: contact.name_tag,
      firstChannel: row.channel,
      firstSharedAt: row.created_at,
      sharedAt: lastSharedAt(row),
    };
    const other = byContact.get(contact.id);
    if (!other) {
      byContact.set(contact.id, entry);
      continue;
    }
    const first =
      (entry.firstSharedAt ?? '') < (other.firstSharedAt ?? '') ? entry : other;
    byContact.set(contact.id, {
      ...entry,
      firstChannel: first.firstChannel,
      firstSharedAt: first.firstSharedAt,
      sharedAt:
        (entry.sharedAt ?? '') > (other.sharedAt ?? '')
          ? entry.sharedAt
          : other.sharedAt,
    });
  }
  return [...byContact.values()].sort((a, b) =>
    (b.sharedAt ?? '').localeCompare(a.sharedAt ?? '')
  );
}

/** The ledger keeps the channel of the first share and the time of the
 *  last, so the two are never worded as one event. */
export function sharedContactSummary(
  contact: Pick<SharedContact, 'firstChannel' | 'sharedAt'>,
  formatDate: (iso: string) => string
): string {
  const first = `First sent by ${contact.firstChannel === 'email' ? 'email' : 'WhatsApp'}`;
  return contact.sharedAt
    ? `Last shared ${formatDate(contact.sharedAt)} · ${first}`
    : first;
}
