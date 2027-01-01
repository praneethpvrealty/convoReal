import type { LiveNote, LiveResult } from './protocol';

/** What an app sends in `cards` when it can show a drafted note. */
export const LIVE_NOTE_CARD = 'note';
export const LIVE_NOTE_PATH = '/api/copilot/live/note';
export const LIVE_NOTE_TITLE = 'Note for ';
export const LIVE_NOTE_SAVE = 'Save note';
export const LIVE_NOTE_SAVING = 'Saving';
export const LIVE_NOTE_SAVED = 'Saved on the contact.';
export const LIVE_NOTE_WAITING = 'Not saved yet. Tap Save note to keep it.';
export const LIVE_NOTE_FAILED = 'Could not save the note. Try again.';
export const LIVE_NOTE_WHO =
  'Who is this note about? Say the client’s name and I will draft it.';
export const LIVE_NOTE_EMPTY = 'What should the note say?';
export const LIVE_NOTE_READ_ONLY =
  'You have view-only access. An agent, coordinator, leader, or manager can add this note.';
export const LIVE_NOTE_LONG =
  'That is too long for one note here. Keep it to a few sentences, or save it in parts.';
/** The longest note a card drafts. It is short enough for the whole text to
 *  ride in the conversation, so a spoken change rewords all of it. */
export const LIVE_NOTE_MAX_CHARS = 400;

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the card sent back, checked before anything is written. */
export function readLiveNote(raw: unknown): LiveNote | null {
  if (!raw || typeof raw !== 'object') return null;
  const { id, contactId, text } = raw as Record<string, unknown>;
  if (typeof id !== 'string' || !ID.test(id)) return null;
  if (typeof contactId !== 'string' || !ID.test(contactId)) return null;
  if (typeof text !== 'string') return null;
  const note = text.trim();
  if (!note || note.length > LIVE_NOTE_MAX_CHARS) return null;
  return { id, contactId, text: note };
}

export function liveNoteCard(
  contact: { id: string; title: string },
  text: string,
  id: string
): LiveResult {
  return {
    title: `${LIVE_NOTE_TITLE}${contact.title}`,
    text,
    groups: [],
    notes: [LIVE_NOTE_WAITING],
    note: { id, contactId: contact.id, text },
  };
}

/** Whether the conversation's last card is a note still to be saved. */
export function isLiveNoteCard(text: string): boolean {
  return (
    text.startsWith(LIVE_NOTE_TITLE) &&
    text.trimEnd().endsWith(LIVE_NOTE_WAITING)
  );
}

/** The card once its note is saved: no button, and a way to the contact. */
export function liveNoteSaved(
  result: LiveResult,
  navigateTo: string
): LiveResult {
  const rest = { ...result };
  delete rest.note;
  return {
    ...rest,
    summary: LIVE_NOTE_SAVED,
    groups: navigateTo
      ? [{ items: [{ label: 'Open the contact', navigateTo }] }]
      : [],
    notes: [],
  };
}

export function readLiveNoteReply(
  ok: boolean,
  payload: unknown
): { navigateTo: string } | { error: string } {
  const body =
    payload && typeof payload === 'object'
      ? (payload as { data?: { navigateTo?: unknown }; error?: unknown })
      : {};
  if (ok && body.data && typeof body.data === 'object') {
    return {
      navigateTo:
        typeof body.data.navigateTo === 'string' ? body.data.navigateTo : '',
    };
  }
  return {
    error:
      typeof body.error === 'string' && body.error
        ? body.error
        : LIVE_NOTE_FAILED,
  };
}
