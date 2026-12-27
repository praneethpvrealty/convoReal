export interface DeviceContactRow {
  key: string;
  name: string;
  phone: string;
}

export type DeviceContactsResult =
  | { status: 'ok'; rows: DeviceContactRow[] }
  | { status: 'denied' }
  | { status: 'unavailable' };

export const DEVICE_CONTACTS_UNAVAILABLE =
  'Importing from your phone needs the latest ConvoReal build. Install the newest version to use it.';
export const DEVICE_CONTACTS_DENIED =
  'Contacts permission denied — allow it in system settings to import.';

interface RawDeviceContact {
  id?: string;
  name?: string;
  phoneNumbers?: { number?: string }[];
}

/** One row per distinct dialable number, sorted by name. Entries with
 *  no number, or one shorter than ten digits, are left out. */
export function deviceContactRows(
  data: RawDeviceContact[]
): DeviceContactRow[] {
  const seen = new Set<string>();
  const list: DeviceContactRow[] = [];
  for (const c of data) {
    const phone = c.phoneNumbers?.[0]?.number?.replace(/[^\d+]/g, '');
    if (!phone || phone.replace(/\D/g, '').length < 10) continue;
    if (seen.has(phone)) continue;
    seen.add(phone);
    list.push({ key: c.id ?? phone, name: c.name ?? '', phone });
  }
  list.sort((a, b) => a.name.localeCompare(b.name));
  return list;
}

export function filterDeviceContacts(
  rows: DeviceContactRow[],
  filter: string
): DeviceContactRow[] {
  const q = filter.trim();
  if (!q) return rows;
  const lower = q.toLowerCase();
  return rows.filter(
    (r) => r.name.toLowerCase().includes(lower) || r.phone.includes(q)
  );
}

/**
 * Ask for the phone book and read it. SDK 57 moved the function API
 * behind /legacy (the default export is the new class-based API and
 * throws on these methods). Loaded lazily so an older installed build
 * that predates this native module degrades gracefully instead of
 * crashing the screen at import.
 */
export async function loadDeviceContacts(): Promise<DeviceContactsResult> {
  let DeviceContacts: typeof import('expo-contacts/legacy');
  try {
    DeviceContacts = await import('expo-contacts/legacy');
  } catch {
    return { status: 'unavailable' };
  }
  const { status } = await DeviceContacts.requestPermissionsAsync();
  if (status !== 'granted') return { status: 'denied' };
  const { data } = await DeviceContacts.getContactsAsync({
    fields: [DeviceContacts.Fields.PhoneNumbers],
    pageSize: 0,
  });
  return { status: 'ok', rows: deviceContactRows(data) };
}

/** The thumbnail the phone keeps for one entry, or null when it has none.
 *  Read per entry, after it is picked, so the photos of people who are
 *  not imported are never loaded. */
export async function deviceContactPhotoUri(
  key: string
): Promise<string | null> {
  const DeviceContacts = await import('expo-contacts/legacy');
  const contact = await DeviceContacts.getContactByIdAsync(key, [
    DeviceContacts.Fields.Image,
  ]);
  return contact?.image?.uri ?? null;
}
