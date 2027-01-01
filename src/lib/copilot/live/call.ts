import type { LiveResult, LiveResultItem } from './protocol';

export const LIVE_CALL_LABEL = 'Call';
export const LIVE_CALL_NO_NUMBER = 'No phone number is saved for this contact.';
export const LIVE_CALL_FAILED =
  'Could not read the number. Open the contact to call.';

/** The contact a row's Call button dials. A row offered as a choice, a
 *  person ticked for a message and every other kind of record have none. */
export function liveCallContactId(
  result: LiveResult,
  item: LiveResultItem
): string | null {
  if (result.pick || item.tick !== undefined) return null;
  return item.ref?.entity === 'contacts' ? item.ref.id : null;
}

export function liveCallLabel(item: LiveResultItem): string {
  return `${LIVE_CALL_LABEL} ${item.label}`;
}

/** The contact as the app's own read returned it, ready to dial. */
export function readLiveCallContact(
  row: unknown
): { id: string; name: string | null; phone: string } | null {
  if (!row || typeof row !== 'object') return null;
  const { id, name, phone } = row as Record<string, unknown>;
  if (typeof id !== 'string' || typeof phone !== 'string') return null;
  const number = phone.trim();
  if (!number) return null;
  return {
    id,
    name: typeof name === 'string' && name.trim() ? name.trim() : null,
    phone: number,
  };
}
