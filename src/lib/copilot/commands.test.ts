import { describe, expect, it } from 'vitest';
import {
  buildCommandMeter,
  commandMonthReset,
  commandMonthStart,
  meterExhaustedReply,
  MONTHLY_COMMAND_ALLOWANCE,
  recognizeCommand,
} from './commands';
import { matchTourIntent } from './intent';

describe('recognizeCommand', () => {
  it.each([
    'Site visit with Ramesh at the HSR flat tomorrow 5 pm',
    'Schedule a meeting with Suresh on Friday at 3pm',
    'Can you book a site visit with Anita tomorrow at 11 am?',
    'Please add a follow-up call with Varun next week',
    'Call Ramesh tomorrow at 10',
    'Remind me to carry the keys',
    'remind me to call the lawyer on Monday',
    'Remind me tomorrow at 9 about the token cheque',
    'remind me on Friday about the agreement',
    'Remind me in 2 hours to call the owner back',
    'remind me by tomorrow 5 pm about the cheque',
    'Set a reminder for Friday 11 am: registration papers',
    'kal 5 baje Ramesh ke saath site visit fix karo',
    'Set a reminder to collect the token cheque on 21st Dec',
    'Tomorrow 5 pm site visit with Ramesh at JP Nagar',
  ])('[CPL-008] reads "%s" as a scheduling instruction', (message) => {
    expect(recognizeCommand(message)).toBe('schedule');
  });

  it.each([
    'How do I schedule a site visit?',
    'schedule a site visit',
    'Who enquired today?',
    'Which contacts have a site visit tomorrow?',
    'Show me the meetings on Friday',
    'What is on my calendar tomorrow?',
    'visits today?',
    "tomorrow's meetings?",
    'Can you remind me what our commission split is?',
    'remind me where the templates page is',
    'Remind me how the token payment works',
    'Can you remind me the steps to add a listing',
    'remind me about the commission split',
    'What did you remind me about today?',
    "Can you remind me of tomorrow's schedule?",
    "remind me about tomorrow's visits",
    'Can you remind me in which project the Ramesh flat is?',
    'remind me on what date the registration is',
    'remind me this is the second visit',
    'Remind me to whom I sent the brochure',
    "remind me today's visits",
    'Remind me tomorrow’s agenda',
    'remind me about the meeting tomorrow?',
    'Site visit kaise schedule karu kal ke liye',
    'Can I book a visit for tomorrow at 5?',
    'which contacts are looking for a flat in HSR under 2 cr?',
    'Mark &Site visit Ramesh done',
    '',
  ])('[CPL-008] leaves "%s" to the rest of the Helper', (message) => {
    expect(recognizeCommand(message)).toBeNull();
  });

  it('[CPL-006] keeps the bare site-visit ask on its guided tour', () => {
    expect(recognizeCommand('schedule a site visit')).toBeNull();
    expect(matchTourIntent('schedule a site visit')).toBe('schedule-visit');
  });

  it('ignores oversized messages', () => {
    expect(recognizeCommand('remind me '.repeat(80))).toBeNull();
  });
});

describe('command meter', () => {
  it('[CPL-010] starts the month at midnight IST', () => {
    expect(
      commandMonthStart(new Date('2026-12-18T10:00:00Z')).toISOString()
    ).toBe('2026-11-30T18:30:00.000Z');
    expect(
      commandMonthStart(new Date('2026-12-31T19:00:00Z')).toISOString()
    ).toBe('2026-12-31T18:30:00.000Z');
    expect(commandMonthReset(new Date('2026-12-18T10:00:00Z'))).toBe(
      '2027-01-01'
    );
  });

  it('[CPL-010] gives every plan an allowance and never a negative balance', () => {
    for (const plan of ['starter', 'solo_pro', 'team', 'agency'] as const) {
      expect(MONTHLY_COMMAND_ALLOWANCE[plan]).toBeGreaterThan(0);
    }
    const now = new Date('2026-12-18T10:00:00Z');
    expect(buildCommandMeter('starter', 3, now)).toEqual({
      used: 3,
      limit: 20,
      remaining: 17,
      resetsOn: '2027-01-01',
    });
    expect(buildCommandMeter('starter', 25, now).remaining).toBe(0);
  });

  it('[CPL-010] says when the allowance resets and never mentions credits', () => {
    const reply = meterExhaustedReply(
      buildCommandMeter('starter', 20, new Date('2026-12-18T10:00:00Z'))
    );
    expect(reply).toContain('all 20');
    expect(reply).toContain('1 January');
    expect(reply).not.toMatch(/credit/i);
  });
});
