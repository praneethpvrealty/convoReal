import { describe, expect, it } from 'vitest';
import {
  liveFollowUpBody,
  liveFollowUpDone,
  liveFollowUpPath,
  liveFollowUpPerson,
  liveFollowUpWords,
  nextLiveFollowUp,
  openedLiveFollowUp,
  readLiveFollowUpChat,
  startLiveFollowUp,
} from './follow-up';

const followUp = {
  broadcastId: 'b1',
  name: 'Harbour View update',
  message: 'The owner has agreed.',
  listing: { id: 'p1', title: 'Harbour View' },
};
const result = {
  title: '',
  notes: [],
  followUp,
  groups: [
    {
      items: ['Tarini Rao', 'Kabir', 'Meher'].map((label, index) => ({
        label,
        tick: index !== 2,
        ref: { entity: 'contacts', id: `c${index}` },
      })),
    },
  ],
};

describe('personal WhatsApp follow-up, one chat at a time', () => {
  it('[CPL-044] goes through the ticked people in order and counts what the member said happened', () => {
    let run = startLiveFollowUp(result);
    expect(liveFollowUpWords(run)).toEqual({
      position: '1 of 2',
      primary: 'Open Tarini’s chat',
      secondary: 'Skip',
    });
    run = openedLiveFollowUp(run);
    expect(liveFollowUpWords(run)).toMatchObject({
      primary: 'Sent. Open Kabir’s chat',
      secondary: 'I did not send it',
    });
    run = nextLiveFollowUp(run, 'sent');
    expect(run.opened).toBe(false);
    expect(liveFollowUpPerson(run)?.name).toBe('Kabir');
    run = openedLiveFollowUp(run);
    expect(liveFollowUpWords(run).primary).toBe('Sent. Finish');
    run = nextLiveFollowUp(run, 'skipped');
    expect(liveFollowUpPerson(run)).toBeNull();
    expect(liveFollowUpDone(run)).toBe(
      '1 sent from your WhatsApp, 1 skipped. Opened links show in Pulse → Shared links.'
    );
  });

  it('[CPL-045] counts a send only when the member says it went: opening or skipping a chat is not one', () => {
    let run = openedLiveFollowUp(startLiveFollowUp(result));
    expect(run.sent).toBe(0);
    run = nextLiveFollowUp(run, 'skipped');
    run = nextLiveFollowUp(run, 'skipped');
    expect(run).toMatchObject({ sent: 0, skipped: 2 });
    expect(liveFollowUpPerson(run)).toBeNull();
    expect(liveFollowUpDone(run)).toBe(
      'Nothing was marked as sent, 2 skipped.'
    );
  });

  it('[CPL-044] asks for one person’s chat with the listing it is about', () => {
    expect(liveFollowUpPath(followUp)).toBe('/api/broadcasts/b1/personal');
    expect(JSON.parse(liveFollowUpBody(followUp, 'c1'))).toEqual({
      contact_id: 'c1',
      property_id: 'p1',
      message: 'The owner has agreed.',
    });
  });

  it('[CPL-044] opens nothing but a WhatsApp chat', () => {
    const url = 'https://wa.me/919800000001?text=Hi';
    expect(readLiveFollowUpChat({ data: { url, linked: true } })).toEqual({
      url,
      linked: true,
    });
    for (const bad of [
      'https://example.com/919800000001?text=Hi',
      'javascript:alert(1)',
      '',
    ]) {
      expect(readLiveFollowUpChat({ data: { url: bad } })).toBeNull();
    }
  });
});
