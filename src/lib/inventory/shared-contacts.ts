import { lastSharedAt } from './recent-share';

export interface SharedContact {
  contactId: string;
  name: string | null;
  phone: string | null;
  classification: string | null;
  nameTag: string | null;
  channel: string | null;
  sharedAt: string | null;
}

interface SharedContactRecord {
  name: string | null;
  phone: string | null;
  classification: string | null;
  name_tag: string | null;
}

export interface SharedContactRow {
  contact_id: string;
  channel: string | null;
  created_at: string | null;
  last_shared_at: string | null;
  contact: SharedContactRecord | SharedContactRecord[] | null;
}

export const SHARED_CONTACT_COLUMNS =
  'contact_id, channel, created_at, last_shared_at, contact:contacts(name, phone, classification, name_tag)';

export function toSharedContacts(rows: SharedContactRow[]): SharedContact[] {
  return rows
    .flatMap((row) => {
      const contact = Array.isArray(row.contact) ? row.contact[0] : row.contact;
      if (!contact) return [];
      return [
        {
          contactId: row.contact_id,
          name: contact.name,
          phone: contact.phone,
          classification: contact.classification,
          nameTag: contact.name_tag,
          channel: row.channel,
          sharedAt: lastSharedAt(row),
        },
      ];
    })
    .sort((a, b) => (b.sharedAt ?? '').localeCompare(a.sharedAt ?? ''));
}

export function sharedChannelLabel(channel: string | null): string {
  return channel === 'email' ? 'Email' : 'WhatsApp';
}
