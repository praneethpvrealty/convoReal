import { describe, expect, it } from 'vitest';
import {
  buildCommandMeter,
  commandMonthReset,
  commandMonthStart,
  meterExhaustedReply,
  MONTHLY_COMMAND_ALLOWANCE,
  completeScheduleTime,
  createRecordEntity,
  needsScheduleTime,
  recognizeCommand,
  SCHEDULE_TIME_REPLY,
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
    'Schedule a meeting with Suresh on Jan 4th at 11:00 a.m.',
    'Site visit with Ramesh on January 4 at 11 a.m.',
    'Book a call with Anita on Sept. 12',
    'Sir, schedule a calendar event uh for meeting Mr. Mohan Rao on 4th of January regarding uh his property in uh uh Mysore road uh for a joint venture.',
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

  it('[CPL-008] reads a calendar event and "following up" as scheduling', () => {
    expect(
      recognizeCommand(
        'Add a calendar event for following up with Varun Somani tomorrow at 5 pm'
      )
    ).toBe('schedule');
  });

  it.each([
    'Add a calendar event for following up with Varun Somani regarding a property opposite to Mini Forest in JP Nagar.',
    'Schedule a follow-up with Varun Somani',
    'Please book a site visit for the Meridian Park flat',
    'Add a reminder about the token cheque',
  ])('[CPL-023] sees that "%s" lacks a day and time', (message) => {
    expect(recognizeCommand(message)).toBeNull();
    expect(needsScheduleTime(message)).toBe(true);
  });

  it.each([
    'schedule a site visit',
    'How do I add a calendar event for a client?',
    'Add call notes for Ramesh',
    'Create a call script for new leads',
    'Add a visit report for Asha',
    'Add a meeting agenda for the team',
    'Schedule a meeting with Suresh on Friday at 3pm',
    'Schedule a meeting with Suresh on Jan 4th',
    'Remind me to carry the keys',
    'Can I book a visit for Ramesh?',
    'Add a 3 BHK flat in HSR Layout for 1.2 crore',
  ])('[CPL-023] does not ask "%s" for a time', (message) => {
    expect(needsScheduleTime(message)).toBe(false);
  });

  it('[CPL-023] joins the answered time to the instruction it was asked about', () => {
    const history = [
      {
        role: 'user' as const,
        text: 'Schedule a follow-up with Varun Somani.',
      },
      { role: 'assistant' as const, text: SCHEDULE_TIME_REPLY },
    ];
    expect(completeScheduleTime('Tomorrow at 5 pm', history)).toBe(
      'Schedule a follow-up with Varun Somani Tomorrow at 5 pm'
    );
    expect(completeScheduleTime('Thanks', history)).toBeNull();
    expect(
      completeScheduleTime("How do I see tomorrow's appointments?", history)
    ).toBeNull();
    expect(
      completeScheduleTime('What is on my calendar tomorrow', history)
    ).toBeNull();
    expect(completeScheduleTime('tomorrow?', history)).toBeNull();
    expect(
      completeScheduleTime('Site visit with Ramesh tomorrow 5 pm', history)
    ).toBeNull();
    expect(completeScheduleTime('Tomorrow at 5 pm', [])).toBeNull();
    expect(
      completeScheduleTime('Tomorrow at 5 pm', [
        history[0],
        { role: 'assistant', text: 'Open Calendar and tap Add.' },
      ])
    ).toBeNull();
  });

  it.each([
    'Schedule on Jan 4th 11:00 a.m.',
    'January 4 at 11',
    'On the 4th of January, 11 a.m.',
    '4th Jan 11 am',
  ])('[CPL-023] joins a spoken date "%s" to the instruction', (answer) => {
    const instruction =
      'schedule a meeting with Mr Mohan Rao regarding his joint venture property in Mysore road';
    expect(needsScheduleTime(instruction)).toBe(true);
    expect(
      completeScheduleTime(answer, [
        { role: 'user', text: instruction },
        { role: 'assistant', text: SCHEDULE_TIME_REPLY },
      ])
    ).toBe(`${instruction} ${answer}`);
  });

  it('ignores oversized messages', () => {
    expect(recognizeCommand('remind me '.repeat(80))).toBeNull();
  });
});

describe('recognizeCommand for record updates', () => {
  const listing = {
    kind: 'property' as const,
    id: '11111111-1111-4111-8111-111111111111',
    label: 'PROP-1018',
  };
  const contact = {
    kind: 'contact' as const,
    id: '22222222-2222-4222-8222-222222222222',
    label: 'Suresh',
  };

  it.each([
    'Change #PROP-1018 price to 1.75 crore and mark it east facing',
    'change PROP 1018 price to 1.75 crore',
    'Update PROP-1018 status to sold',
    'Please mark PROP-1018 as sold',
    'PROP-1018 price is now 1.6 crore',
    'Can you set PROP-1018 rent to 45000?',
    'Reduce the price of PROP-1018 to 1.5 cr',
  ])('[CPL-013] reads "%s" as an update', (message) => {
    expect(recognizeCommand(message)).toBe('update');
  });

  it.each([
    ['@Suresh is now a Buyer', contact],
    ['Set @Suresh email to suresh@example.com', contact],
    ['Change the price to 1.75 crore', listing],
  ])(
    '[CPL-013] reads "%s" with a picked record as an update',
    (message, entity) => {
      expect(recognizeCommand(message, [entity])).toBe('update');
    }
  );

  it.each([
    'What is the price of PROP-1018?',
    'Who enquired about PROP-1018 this week?',
    'Share #PROP-1018',
    'How do I change the price of PROP-1018?',
    'Change the price to 1.75 crore',
    'PROP-1018 has a lift',
    'Set up a meeting at PROP-1018',
  ])('[CPL-013] leaves "%s" to the rest of the Helper', (message) => {
    expect(recognizeCommand(message)).toBeNull();
  });

  it.each([
    'Change the Bilekahalli property price to 85 lakh',
    'BTM property is now sold',
    'Mark the HSR residential property as sold',
    "Change Ramesh's email to ramesh@example.com",
    'Mark Ramesh as buyer',
    'Sony corner rent should be 2 lakh',
    "Change Ramesh's name to Suresh",
    'Change the BTM property type to commercial',
  ])(
    '[CPL-014] reads "%s" as an update without a code or a pick',
    (message) => {
      expect(recognizeCommand(message)).toBe('update');
    }
  );

  it.each([
    'Make a flyer for the BTM property',
    'Make a new listing in BTM for rent',
    'Make a flyer with the price for the BTM property',
    'Update me on the BTM property',
    'What is the price of the BTM property?',
    'Change my email address',
    'Show me HSR listings',
    'Site visit at the BTM property tomorrow 5 pm',
  ])('[CPL-014] does not read "%s" as an update', (message) => {
    expect(recognizeCommand(message)).not.toBe('update');
  });

  it('[CPL-013] still schedules when a visit names a listing', () => {
    expect(
      recognizeCommand('Site visit at PROP-1018 tomorrow 5 pm', [listing])
    ).toBe('schedule');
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

describe('recognizeCommand for adding records (CPL-016)', () => {
  it.each([
    'Add a 3 BHK flat in HSR Layout for 1.2 crore',
    'please add new listing: villa in Whitefield, 4.5 crore',
    'Create a residential plot in Devanahalli 30x40 for 65 lakh',
    'New property commercial shop in BTM for rent 40k',
    'Add contact Ramesh Kumar 98450 12345 buyer',
    'add lead Priya, 9845012345, wants 2 BHK in Bellandur',
    'Save Suresh 98450 12345',
  ])('[CPL-016] reads "%s" as an add', (message) => {
    expect(recognizeCommand(message)).toBe('create');
  });

  it.each([
    'how do I add a listing?',
    'Add a site visit with Ramesh tomorrow at 5 pm',
    'add a note to the HSR flat',
    'what is a lead',
    'Add reminder to call Ramesh 98450 12345',
    'Add task call Suresh 98450 12345',
  ])('[CPL-016] does not read "%s" as an add', (message) => {
    expect(recognizeCommand(message)).not.toBe('create');
  });

  it('[CPL-016] tells a contact from a listing', () => {
    expect(createRecordEntity('Add contact Ramesh 98450 12345')).toBe(
      'contact'
    );
    expect(createRecordEntity('Save Suresh 98450 12345')).toBe('contact');
    expect(
      createRecordEntity('Add a 3 BHK flat in HSR Layout for 1.2 crore')
    ).toBe('property');
    expect(
      createRecordEntity('Add a 3 BHK flat in HSR, owner Ramesh 98450 12345')
    ).toBe('property');
    expect(createRecordEntity('Add a plot, seller wants 65 lakh')).toBe(
      'property'
    );
    expect(createRecordEntity('Add a flat number 402 in Prestige')).toBe(
      'property'
    );
  });
});

describe('recognizeCommand for contact areas [CPL-015]', () => {
  it.each([
    "Add BTM Layout to Suresh's areas",
    'add BTM to @Suresh areas',
    "Remove HSR from Suresh's areas",
    "Set Suresh's areas to BTM and HSR",
  ])('[CPL-015] reads "%s" as an update', (message) => {
    expect(recognizeCommand(message)).toBe('update');
  });

  it.each([
    'Add the HSR flat photos to the album',
    'Add Ramesh to the WhatsApp group',
  ])('[CPL-015] does not read "%s" as an update', (message) => {
    expect(recognizeCommand(message)).toBeNull();
  });
});
