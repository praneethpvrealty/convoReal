import { describe, expect, it } from 'vitest';
import { liveHistoryText } from './command-card';
import {
  isLiveNoteCard,
  LIVE_NOTE_FAILED,
  LIVE_NOTE_MAX_CHARS,
  LIVE_NOTE_SAVED,
  LIVE_NOTE_WAITING,
  liveNoteCard,
  liveNoteSaved,
  readLiveNote,
  readLiveNoteReply,
} from './note';
import { liveNextHint } from './protocol';

const CONTACT = '11111111-1111-4111-8111-111111111111';
const NOTE = '22222222-2222-4222-8222-222222222222';

describe('a note drafted in Helper Live', () => {
  it('[CPL-059] waits on the card until it is saved', () => {
    const card = liveNoteCard(
      { id: CONTACT, title: 'Anand Rao' },
      'Wants possession by March.',
      NOTE
    );
    expect(card).toEqual({
      title: 'Note for Anand Rao',
      text: 'Wants possession by March.',
      groups: [],
      notes: [LIVE_NOTE_WAITING],
      note: {
        id: NOTE,
        contactId: CONTACT,
        text: 'Wants possession by March.',
      },
    });
    expect(liveHistoryText(card)).toBe(
      `Note for Anand Rao\nWants possession by March.\n${LIVE_NOTE_WAITING}`
    );
    expect(isLiveNoteCard(liveHistoryText(card))).toBe(true);
    expect(liveNextHint(card)).toBe('Say a change to the note, or save it.');

    const longest = liveNoteCard(
      { id: CONTACT, title: `Anand Rao ${'of Aryavarta Ventures '.repeat(6)}` },
      'a'.repeat(LIVE_NOTE_MAX_CHARS),
      NOTE
    );
    const carried = liveHistoryText(longest);
    expect(carried.length).toBeLessThanOrEqual(500);
    expect(carried).toContain(`\n${'a'.repeat(LIVE_NOTE_MAX_CHARS)}\n`);
    expect(isLiveNoteCard(carried)).toBe(true);

    const saved = liveNoteSaved(card, `/contacts?contactId=${CONTACT}`);
    expect(saved.note).toBeUndefined();
    expect(saved.summary).toBe(LIVE_NOTE_SAVED);
    expect(saved.text).toBe('Wants possession by March.');
    expect(saved.groups).toEqual([
      {
        items: [
          {
            label: 'Open the contact',
            navigateTo: `/contacts?contactId=${CONTACT}`,
          },
        ],
      },
    ]);
    expect(isLiveNoteCard(liveHistoryText(saved))).toBe(false);
    expect(liveNextHint(saved)).toBe('Ask a follow-up or start the next task.');
  });

  it('[CPL-059] reads only a whole note back from the card', () => {
    const note = {
      id: NOTE,
      contactId: CONTACT,
      text: '  Budget is 2 crore. ',
    };
    expect(readLiveNote(note)).toEqual({ ...note, text: 'Budget is 2 crore.' });
    for (const bad of [
      null,
      'note',
      { ...note, id: 'n1' },
      { ...note, contactId: 'c1' },
      { ...note, text: '   ' },
      { ...note, text: 7 },
      { ...note, text: 'a'.repeat(LIVE_NOTE_MAX_CHARS + 1) },
    ]) {
      expect(readLiveNote(bad)).toBeNull();
    }
  });

  it('[CPL-059] reads the answer to a save', () => {
    expect(
      readLiveNoteReply(true, { data: { navigateTo: '/contacts' } })
    ).toEqual({ navigateTo: '/contacts' });
    expect(
      readLiveNoteReply(false, { error: 'That contact is no longer here.' })
    ).toEqual({ error: 'That contact is no longer here.' });
    expect(readLiveNoteReply(false, null)).toEqual({ error: LIVE_NOTE_FAILED });
  });
});
