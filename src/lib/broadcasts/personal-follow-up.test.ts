import { describe, expect, it } from 'vitest';
import {
  broadcastFollowUpMessage,
  cutText,
  FOLLOW_UP_MESSAGE_MAX,
  FOLLOW_UP_NAME,
  limitFollowUp,
  namedFollowUp,
  personalFollowUpText,
  undeliveredReason,
} from './personal-follow-up';

describe('broadcastFollowUpMessage', () => {
  it('[CPL-044] repeats what a hand-written broadcast said', () => {
    expect(
      broadcastFollowUpMessage(
        {
          template_name: 'agency_update_notice',
          template_variables: {
            '1': { type: 'field', value: 'name' },
            '2': { type: 'static', value: 'Harbour Realty' },
            '3': { type: 'static', value: 'The owner has agreed.\nCall us.' },
          },
        },
        'Hi {{1}}, an update from {{2}}: {{3}}'
      )
    ).toBe('The owner has agreed. Call us.');
  });

  it('[CPL-044] fills a template with its fixed values and leaves the name for each person', () => {
    const body = 'Hi {{1}}, happy {{2}}!';
    expect(
      broadcastFollowUpMessage(
        {
          template_name: 'occasion_greeting',
          template_variables: {
            '1': { type: 'field', value: 'name' },
            '2': { type: 'static', value: 'Diwali' },
          },
        },
        body
      )
    ).toBe(`Hi ${FOLLOW_UP_NAME}, happy Diwali!`);
    expect(
      broadcastFollowUpMessage(
        {
          template_name: 'occasion_greeting',
          template_variables: {
            '1': { type: 'field', value: 'name' },
            '2': { type: 'custom_field', value: 'x' },
          },
        },
        body
      )
    ).toBeNull();
  });
});

describe('personalFollowUpText', () => {
  it('[CPL-044] greets them, says who is writing and gives them their own link', () => {
    expect(
      personalFollowUpText({
        name: 'Tarini Rao',
        sender: 'Meher from Harbour Realty',
        message: 'The owner has agreed.',
        link: 'https://example.test/p?s=1',
      })
    ).toBe(
      'Hi Tarini, this is Meher from Harbour Realty.\n\nThe owner has agreed.\n\n📸 Photos and full details:\nhttps://example.test/p?s=1'
    );
    expect(
      personalFollowUpText({
        name: null,
        sender: 'Meher',
        message: `Hi ${FOLLOW_UP_NAME}, happy Diwali!`,
        link: null,
      })
    ).toBe('Hi there, happy Diwali!');
  });
});

describe('limitFollowUp', () => {
  it('[CPL-044] never cuts the name placeholder in half', () => {
    const limit = FOLLOW_UP_MESSAGE_MAX;
    expect(limitFollowUp(`  Hi ${FOLLOW_UP_NAME}  `)).toBe(
      `Hi ${FOLLOW_UP_NAME}`
    );
    for (let kept = 1; kept < FOLLOW_UP_NAME.length; kept += 1) {
      const text = 'x'.repeat(limit - kept);
      expect(limitFollowUp(`${text}${FOLLOW_UP_NAME} and more`)).toBe(text);
    }
    const whole = `${'x'.repeat(limit - FOLLOW_UP_NAME.length)}${FOLLOW_UP_NAME}`;
    expect(limitFollowUp(`${whole} and more`)).toBe(whole);
  });
});

describe('cutText', () => {
  it('[CPL-044] never leaves half an emoji, which would break the chat link', () => {
    const text = 'x'.repeat(FOLLOW_UP_MESSAGE_MAX - 1);
    expect(limitFollowUp(`${text}📸 and more`)).toBe(text);
    expect(cutText('ab📸', 3)).toBe('ab');
    expect(cutText('ab📸', 4)).toBe('ab📸');
    expect(cutText('ab📸', 120)).toBe('ab📸');
  });
});

describe('namedFollowUp', () => {
  it('[CPL-044] writes a name with replacement characters as it is', () => {
    expect(namedFollowUp(`Hi ${FOLLOW_UP_NAME}!`, "Raj$&$'")).toBe(
      "Hi Raj$&$'!"
    );
  });
});

describe('undeliveredReason', () => {
  const now = new Date('2026-12-25T06:00:00Z');
  it('[CPL-044] tells a WhatsApp limit from a number that cannot be reached and a stop', () => {
    expect(
      undeliveredReason(
        {
          error_message:
            'WhatsApp temporarily limited marketing messages to this contact.',
          retry_after: '2026-12-26T04:30:00Z',
        },
        now
      )
    ).toEqual({
      reason: expect.stringMatching(
        /^WhatsApp marketing limit until 26 Dec, 10:00\sam$/i
      ),
    });
    expect(
      undeliveredReason(
        { error_message: '[Error 131049] Not delivered', retry_after: null },
        now
      )
    ).toEqual({ reason: 'WhatsApp marketing limit' });
    expect(
      undeliveredReason(
        {
          error_message: 'Message undeliverable: Message Undeliverable.',
          retry_after: null,
        },
        now
      ).blocked
    ).toBe('number');
    expect(
      undeliveredReason(
        { error_message: 'Contact opted out', retry_after: null },
        now
      ).blocked
    ).toBe('stop');
    expect(
      undeliveredReason({ error_message: null, retry_after: null }, now)
    ).toEqual({ reason: 'Did not arrive' });
  });
});
