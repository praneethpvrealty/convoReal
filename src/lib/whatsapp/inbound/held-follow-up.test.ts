import { describe, expect, it } from 'vitest';
import { heldFollowUp } from './held-follow-up';
import type { HeldThreadRow } from './held-replay';

const NOW = new Date('2026-12-23T07:30:00.000Z');

function row(
  sender: string,
  minute: number,
  text: string,
  type = 'text'
): HeldThreadRow {
  return {
    sender_type: sender,
    content_type: type,
    content_text: text,
    created_at: new Date(Date.UTC(2026, 11, 23, 7, minute)).toISOString(),
    message_id: `wamid.${minute}`,
  };
}

const followUp = (client: string, ...answers: string[]) =>
  heldFollowUp(
    [
      row('customer', 0, client),
      ...answers.map((text, i) => row('agent', i + 1, text)),
    ],
    NOW,
    'Sridhar Rao'
  );
const read = (client: string, ...answers: string[]) => {
  const found = followUp(client, ...answers);
  return found?.kind === 'call'
    ? found.due.toISOString().slice(0, 10)
    : (found?.kind ?? null);
};

describe('[INB-065] the date a client put the conversation off to', () => {
  it.each([
    ['Next week  I will contact you', '2026-12-30'],
    ["I'll let you know tomorrow", '2026-12-24'],
    ['Busy now. Will call you after 10 days', '2027-01-02'],
    ['Call me next week', '2026-12-30'],
    ["Can't decide now, will confirm next week", '2026-12-30'],
    ['Let u know by 5 January', '2027-01-05'],
    ['Yes next week', '2026-12-30'],
    ['You need to wait for a week', '2026-12-30'],
    ['Will call on Monday', '2026-12-28'],
    ['Will plan and inform sir', '2026-12-30'],
    ['We need time', '2026-12-30'],
  ])('reads "%s"', (text, due) => {
    expect(read(text, 'Noted sir.')).toBe(due);
  });

  it.each([
    'Next week is my wedding',
    'Will call you in 10 mins',
    'I will discuss with family today',
    "Don't call me next week",
    'We visited on 5 December and will discuss',
    'Ok',
  ])('leaves "%s" alone', (text) => {
    expect(read(text, 'Noted sir.')).toBeNull();
  });

  it.each([
    'Sure, which day suits you?',
    'Ok, I will call you on Monday',
    'Done, blocked 4 pm for you',
    'Ok sir, talk next week',
  ])('leaves it to the agent who answered "%s"', (answer) => {
    expect(read('Next week I will contact you', answer)).toBeNull();
  });

  it('needs the line answered, and nothing but the team since', () => {
    expect(read('Next week I will contact you')).toBeNull();
    expect(
      heldFollowUp(
        [
          row('customer', 0, 'Next week I will contact you'),
          row('agent', 1, 'Noted'),
          row('bot', 2, 'Shall I schedule a call'),
        ],
        NOW
      )
    ).toBeNull();
    expect(
      heldFollowUp(
        [
          row('customer', 0, 'Next week I will contact you'),
          row('agent', 1, 'Brochure', 'document'),
        ],
        NOW
      )
    ).toBeNull();
  });
});

describe('[INB-065] a request the team only acknowledged', () => {
  it.each([
    'Won’t be keen on this',
    'Will come next week to see the site',
    'Call me sir',
    'Looking for 3bhk in Whitefield under 2 cr',
    'Send photos',
    'Will you call me next week?',
  ])('hands "%s" back to the bot', (text) => {
    expect(read(text, 'Ok sir')).toBe('replay');
    expect(read(text, 'Sure Noted.')).toBe('replay');
    expect(read(text, 'Ok Mr Sridhar 👍')).toBe('replay');
    expect(read(text, 'ok will send photos')).toBeNull();
    expect(read(text, 'Yes visit is confirmed')).toBeNull();
    expect(read(text, 'Ok sending')).toBeNull();
    expect(read(text, 'Yes sir')).toBeNull();
    expect(read(text, 'I have one option in Hebbal for 1.8 cr')).toBeNull();
  });

  it.each([
    'Will send the photos',
    'He’s quoting very high',
    'And road acess not ok',
    'All details replied',
  ])('leaves "%s" alone', (text) => {
    expect(read(text, 'Ok')).toBeNull();
  });
});

it('[INB-065] files nothing once the time for the call has passed', () => {
  const at = (text: string, now: string) =>
    heldFollowUp(
      [row('customer', 0, text), row('agent', 1, 'Noted')],
      new Date(now)
    )?.kind ?? null;
  const next = row('customer', 0, '').created_at.slice(0, 10);
  const day = new Date(new Date(`${next}T00:00:00Z`).getTime() + 86_400_000)
    .toISOString()
    .slice(0, 10);
  expect(at('I will contact you tomorrow', `${day}T05:00:00Z`)).toBe('call');
  expect(at('I will contact you tomorrow', `${day}T06:00:00Z`)).toBeNull();
  expect(at('Call me tomorrow at 4 pm', `${day}T06:00:00Z`)).toBe('call');
});
