import { describe, expect, it } from 'vitest';
import {
  buildPropertyInterestAnswer,
  interestReasonLabel,
  isPropertyInterestQuestion,
  parsePropertyInterestQuestion,
  parsePropertyInterestRetry,
  readInterestWindow,
  type PropertyInterestMatch,
  type PropertyInterestQuery,
} from './property-interest';
import { isContactSearchQuestion } from './contact-search';

const NOW = new Date('2026-10-10T06:00:00Z');
const PROPERTY_ID = '22222222-2222-4222-8222-222222222222';
const CONTACT_ID = '11111111-1111-4111-8111-111111111111';
const CONVERSATION_ID = '44444444-4444-4444-8444-444444444444';

function query(
  overrides: Partial<PropertyInterestQuery> = {}
): PropertyInterestQuery {
  return {
    direction: 'contacts',
    propertyIds: [],
    ownerContactIds: [],
    ownerName: 'Adithi',
    propertyProbe: null,
    contactIds: [],
    contactName: null,
    signal: 'any',
    since: null,
    sinceLabel: null,
    across: false,
    ...overrides,
  };
}

function match(
  overrides: Partial<PropertyInterestMatch> = {}
): PropertyInterestMatch {
  return {
    propertyId: PROPERTY_ID,
    propertyTitle: 'Prime Corner Commercial Plot for Sale',
    propertyCode: 'PROP-1023',
    contactId: CONTACT_ID,
    label: 'Ramesh',
    classification: 'Buyer',
    enquired: true,
    viewsCount: 2,
    shortlisted: false,
    visited: false,
    liked: false,
    interested: false,
    journeyStage: null,
    journeyStatus: null,
    lastAt: '2026-10-08T10:00:00Z',
    conversationId: null,
    ...overrides,
  };
}

describe('parsePropertyInterestQuestion', () => {
  it.each([
    [
      "List out all the buyers who had showed interest in Adithi's property",
      'Adithi',
    ],
    [
      'List out all the buyers who had showed interest in property where Adithi is the owner',
      'Adithi',
    ],
    ["who enquired about adithi's listing", 'adithi'],
    ['buyers interested in the property owned by Adithi', 'Adithi'],
    ['who all are interested in the listing of owner Adithi Rao', 'Adithi Rao'],
    ['Adithi is the owner, who enquired about her property', 'Adithi'],
    ["list buyers for Adithi's property", 'Adithi'],
    ['kaun kaun ne Adithi ki property dekha', 'Adithi'],
  ])('[CPL-004] reads the owner out of "%s"', (message, owner) => {
    const parsed = parsePropertyInterestQuestion(message, [], NOW);
    expect(parsed?.direction).toBe('contacts');
    expect(parsed?.ownerName).toBe(owner);
    expect(parsed?.propertyProbe).toBeNull();
  });

  it.each([
    ['who showed interest in PROP-1023', 'PROP-1023'],
    [
      'who enquired about the Banashankari commercial plot',
      'Banashankari commercial plot',
    ],
    [
      'which contacts shortlisted the property called Prime Corner',
      'Prime Corner',
    ],
    [
      'who visited "Prime Corner Commercial Plot"',
      'Prime Corner Commercial Plot',
    ],
  ])('[CPL-004] reads a listing probe out of "%s"', (message, probe) => {
    const parsed = parsePropertyInterestQuestion(message, [], NOW);
    expect(parsed?.direction).toBe('contacts');
    expect(parsed?.propertyProbe).toBe(probe);
    expect(parsed?.ownerName).toBeNull();
  });

  it.each([
    'view #Prime Corner',
    'open #Prime Corner',
    'show #Prime Corner enquiries',
  ])('[CPL-004] leaves "%s" to entity navigation', (message) => {
    expect(
      parsePropertyInterestQuestion(
        message,
        [{ kind: 'property', id: PROPERTY_ID, label: 'Prime Corner' }],
        NOW
      )
    ).toBeNull();
  });

  it.each([
    [
      'Get me all interested buyers for the #KHB Plot for sale in Suryanagar phase 2 property.',
      'KHB Plot for sale in Suryanagar phase 2',
      null,
    ],
    ['who viewed #Prime Corner this week', 'Prime Corner', 'this week'],
    [
      'who viewed #Prime Corner in the last 7 days',
      'Prime Corner',
      'in the last 7 days',
    ],
    [
      'who enquired about #Tower 2 Phase 1 in the last 24 hours',
      'Tower 2 Phase 1',
      'in the last 24 hours',
    ],
    [
      'which buyers enquired about #Prime Corner, today',
      'Prime Corner',
      'today',
    ],
  ])(
    '[CPL-004] reads the typed # reference out of "%s" when the selected property never reached the server',
    (message, probe, sinceLabel) => {
      const parsed = parsePropertyInterestQuestion(message, [], NOW);
      expect(parsed?.direction).toBe('contacts');
      expect(parsed?.propertyIds).toEqual([]);
      expect(parsed?.propertyProbe).toBe(probe);
      expect(parsed?.ownerName).toBeNull();
      expect(parsed?.sinceLabel).toBe(sinceLabel);
    }
  );

  it('[CPL-004] reads typed @ references when the selected contact never reached the server', () => {
    const owner = parsePropertyInterestQuestion(
      "who enquired about @Adithi's property",
      [],
      NOW
    );
    expect(owner?.direction).toBe('contacts');
    expect(owner?.ownerName).toBe('Adithi');
    const subject = parsePropertyInterestQuestion(
      'which listings did @Ramesh view?',
      [],
      NOW
    );
    expect(subject?.direction).toBe('properties');
    expect(subject?.contactName).toBe('Ramesh');
    expect(subject?.signal).toBe('viewed');
  });

  it('[CPL-004] prefers a selected # property over any name in the text', () => {
    const parsed = parsePropertyInterestQuestion(
      "who enquired about #Prime Corner, Adithi's property",
      [{ kind: 'property', id: PROPERTY_ID, label: 'Prime Corner' }],
      NOW
    );
    expect(parsed?.propertyIds).toEqual([PROPERTY_ID]);
    expect(parsed?.ownerName).toBeNull();
  });

  it('[CPL-004] reads a selected @ contact as the owner when the question is about their property', () => {
    const parsed = parsePropertyInterestQuestion(
      "who showed interest in @Adithi's property",
      [{ kind: 'contact', id: CONTACT_ID, label: 'Adithi' }],
      NOW
    );
    expect(parsed?.direction).toBe('contacts');
    expect(parsed?.ownerContactIds).toEqual([CONTACT_ID]);
  });

  it.each([
    ['what properties did Ramesh enquire about', 'Ramesh', 'enquired'],
    ['what has Ramesh enquired about?', 'Ramesh', 'enquired'],
    ['what did Ramesh visit?', 'Ramesh', 'visited'],
    ['what did Ramesh shortlist?', 'Ramesh', 'shortlisted'],
    ['what has Ramesh been viewing?', 'Ramesh', 'viewed'],
    ['What is Ramesh Kumar interested in', 'Ramesh Kumar', 'any'],
    ['which has Ramesh viewed this week', 'Ramesh', 'viewed'],
    [
      'which listings has Ramesh Kumar viewed this month',
      'Ramesh Kumar',
      'viewed',
    ],
    ["Ramesh's enquiries", 'Ramesh', 'enquired'],
    ['properties that Ramesh is interested in', 'Ramesh', 'any'],
  ])(
    '[CPL-004] turns "%s" around to the listings one contact engaged with',
    (message, name, signal) => {
      const parsed = parsePropertyInterestQuestion(message, [], NOW);
      expect(parsed?.direction).toBe('properties');
      expect(parsed?.contactName).toBe(name);
      expect(parsed?.signal).toBe(signal);
    }
  );

  it('[CPL-004] reads a selected @ contact as the subject of "which properties did they view"', () => {
    const parsed = parsePropertyInterestQuestion(
      'which properties did @Ramesh view',
      [{ kind: 'contact', id: CONTACT_ID, label: 'Ramesh' }],
      NOW
    );
    expect(parsed?.direction).toBe('properties');
    expect(parsed?.contactIds).toEqual([CONTACT_ID]);
    expect(parsed?.contactName).toBeNull();
    expect(parsed?.signal).toBe('viewed');
  });

  it.each([
    [
      "Which buyers viewed Adithi's plot in the last 7 days?",
      'viewed',
      'in the last 7 days',
    ],
    ["who enquired about adithi's listing this week", 'enquired', 'this week'],
    ["which contacts shortlisted Adithi's property", 'shortlisted', null],
    ["who had a site visit for Adithi's property", 'visited', null],
    ["who liked Adithi's listing", 'liked', null],
    ["who tapped interested on Adithi's listing", 'interested', null],
    [
      "who clicked interested on Adithi's plot this week",
      'interested',
      'this week',
    ],
    [
      "which leads said they were interested in Adithi's plot this week",
      'any',
      'this week',
    ],
    ["who is interested in Adithi's property", 'any', null],
  ])(
    '[CPL-004] reads the signal and window out of "%s"',
    (message, signal, sinceLabel) => {
      const parsed = parsePropertyInterestQuestion(message, [], NOW);
      expect(parsed?.signal).toBe(signal);
      expect(parsed?.sinceLabel).toBe(sinceLabel);
      expect(parsed?.since == null).toBe(sinceLabel == null);
    }
  );

  it.each([
    'who enquired today',
    "today's enquiries",
    'which buyers viewed listings this week',
    'what has been viewed this week?',
  ])('[CPL-004] reads "%s" as every listing inside the window', (message) => {
    const parsed = parsePropertyInterestQuestion(message, [], NOW);
    expect(parsed?.direction).toBe('contacts');
    expect(parsed?.across).toBe(true);
    expect(parsed?.since).toBeTruthy();
  });

  it.each([
    'which buyers are interested in my listing',
    'who viewed this property',
  ])('[CPL-004] asks for the listing when "%s" names none', (message) => {
    const parsed = parsePropertyInterestQuestion(message, [], NOW);
    expect(parsed?.across).toBe(false);
    expect(parsed?.ownerName).toBeNull();
    expect(parsed?.propertyProbe).toBeNull();
    const { reply, links } = buildPropertyInterestAnswer(parsed!, {
      properties: [],
      contacts: [],
      matches: [],
      total: 0,
    });
    expect(reply).toContain('pick it with #');
    expect(links).toEqual([
      { label: 'Open Inventory', navigateTo: '/inventory' },
    ]);
  });

  it.each([
    'buyers interested in JP Nagar',
    'contacts looking for 3 bhk in HSR Layout under 2 cr',
    'show me leads interested in plots near Sarjapur',
    'Share me contacts who are interested in residential plots in JP Nagar',
    'Contact who is looking for residential property in JP Nagar',
    'share the property with contacts who enquired',
    "send the brochure to buyers who enquired about Adithi's property",
    'how do I see who viewed my property',
    'Why are my leads not showing up in the inbox?',
    'Who is the owner of PROP-12',
    'open @Praveen',
    'What is a lead temperature?',
  ])('[CPL-004] leaves "%s" to the other intents', (message) => {
    expect(isPropertyInterestQuestion(message)).toBe(false);
  });

  it('[CPL-004] still runs the reported question ahead of the preference search it used to fall into', () => {
    const message =
      "List out all the buyers who had showed interest in Adithi's property";
    expect(isPropertyInterestQuestion(message)).toBe(true);
    expect(isContactSearchQuestion(message)).toBe(true);
  });
});

describe('readInterestWindow', () => {
  it('[CPL-004] starts "today" at IST midnight', () => {
    expect(readInterestWindow('who enquired today', NOW)).toEqual({
      since: '2026-10-09T18:30:00.000Z',
      sinceLabel: 'today',
    });
    expect(readInterestWindow('last 3 days', NOW).since).toBe(
      '2026-10-06T18:30:00.000Z'
    );
    expect(readInterestWindow('who viewed in the last 24 hours', NOW)).toEqual({
      since: '2026-10-09T06:00:00.000Z',
      sinceLabel: 'in the last 24 hours',
    });
    expect(readInterestWindow('who enquired', NOW)).toEqual({
      since: null,
      sinceLabel: null,
    });
  });
});

describe('buildPropertyInterestAnswer', () => {
  const property = {
    id: PROPERTY_ID,
    title: 'Prime Corner Commercial Plot for Sale',
    code: 'PROP-1023',
    ownerName: 'Adithi',
  };

  it('[CPL-004] lists who showed interest with contact-card links and the listing, never a phone number', () => {
    const { reply, links } = buildPropertyInterestAnswer(query(), {
      properties: [property],
      contacts: [],
      matches: [
        match(),
        match({
          contactId: '33333333-3333-4333-8333-333333333333',
          label: 'Suresh',
          classification: null,
          enquired: false,
          viewsCount: 1,
          journeyStage: 'Shortlist',
          journeyStatus: 'dropped',
          lastAt: '2026-10-07T10:00:00Z',
        }),
      ],
      total: 2,
    });
    expect(reply).toBe(
      [
        "2 contacts showed interest in Prime Corner Commercial Plot for Sale (Adithi's listing):",
        '• Ramesh — Buyer · Enquired · 2 views · 8 Oct',
        '• Suresh — Viewed · Dropped after Shortlist · 7 Oct',
        '',
        'Tap a name to open the contact.',
      ].join('\n')
    );
    expect(links).toEqual([
      {
        label: 'Ramesh',
        subtitle: 'Buyer · Enquired · 2 views',
        navigateTo: `/contacts?contactId=${CONTACT_ID}`,
      },
      {
        label: 'Suresh',
        subtitle: 'Viewed · Dropped after Shortlist',
        navigateTo: '/contacts?contactId=33333333-3333-4333-8333-333333333333',
      },
      {
        label: 'Open Prime Corner Commercial Plot for Sale',
        subtitle: 'PROP-1023',
        navigateTo: `/inventory?propertyId=${PROPERTY_ID}`,
      },
    ]);
    expect(JSON.stringify({ reply, links })).not.toMatch(/phone|\+91/i);
  });

  it('[CPL-004] adds a Message link into the WhatsApp thread beside each contact that has one', () => {
    const { reply, links } = buildPropertyInterestAnswer(query(), {
      properties: [property],
      contacts: [],
      matches: [
        match({ conversationId: CONVERSATION_ID }),
        match({
          contactId: '33333333-3333-4333-8333-333333333333',
          label: 'Suresh',
          classification: null,
          enquired: false,
          viewsCount: 1,
          lastAt: '2026-10-07T10:00:00Z',
        }),
      ],
      total: 2,
    });
    expect(reply.split('\n').at(-1)).toBe(
      'Tap a name to open the contact, or Message to open their WhatsApp thread.'
    );
    expect(links).toEqual([
      {
        label: 'Ramesh',
        subtitle: 'Buyer · Enquired · 2 views',
        navigateTo: `/contacts?contactId=${CONTACT_ID}`,
      },
      {
        label: 'Message Ramesh',
        subtitle: 'Open the WhatsApp thread',
        navigateTo: `/inbox?c=${CONVERSATION_ID}`,
      },
      {
        label: 'Suresh',
        subtitle: 'Viewed',
        navigateTo: '/contacts?contactId=33333333-3333-4333-8333-333333333333',
      },
      {
        label: 'Open Prime Corner Commercial Plot for Sale',
        subtitle: 'PROP-1023',
        navigateTo: `/inventory?propertyId=${PROPERTY_ID}`,
      },
    ]);
    expect(JSON.stringify({ reply, links })).not.toMatch(/phone|\+91/i);
  });

  it('[CPL-004] offers the thread on the reverse question too', () => {
    const { reply, links } = buildPropertyInterestAnswer(
      query({
        direction: 'properties',
        ownerName: null,
        contactName: 'Ramesh',
      }),
      {
        properties: [],
        contacts: [
          { id: CONTACT_ID, label: 'Ramesh', classification: 'Buyer' },
        ],
        matches: [match({ conversationId: CONVERSATION_ID })],
        total: 1,
      }
    );
    expect(reply.split('\n').at(-1)).toBe(
      'Tap a listing to open it, or Message to open the WhatsApp thread.'
    );
    expect(links.slice(1)).toEqual([
      {
        label: 'Open Ramesh',
        subtitle: 'Buyer',
        navigateTo: `/contacts?contactId=${CONTACT_ID}`,
      },
      {
        label: 'Message Ramesh',
        subtitle: 'Open the WhatsApp thread',
        navigateTo: `/inbox?c=${CONVERSATION_ID}`,
      },
    ]);
  });

  it('[CPL-004] points at the listing audience when more engaged than it can show', () => {
    const { reply, links } = buildPropertyInterestAnswer(
      query({
        signal: 'enquired',
        sinceLabel: 'this week',
        since: NOW.toISOString(),
      }),
      { properties: [property], contacts: [], matches: [match()], total: 9 }
    );
    expect(reply.split('\n')[0]).toBe(
      "9 contacts enquired about Prime Corner Commercial Plot for Sale (Adithi's listing) this week. Latest 1:"
    );
    expect(links[1]).toEqual({
      label: 'Listing audience',
      subtitle: 'Everyone who enquired or viewed',
      navigateTo: `/inventory?sharePropertyId=${PROPERTY_ID}&shareAudience=1`,
    });
  });

  it('[CPL-004] says when a found listing has no interest yet, and when no listing was found', () => {
    const none = buildPropertyInterestAnswer(query(), {
      properties: [property],
      contacts: [],
      matches: [],
      total: 0,
    });
    expect(none.reply).toBe(
      "No contact has enquired about, viewed, shortlisted or visited Prime Corner Commercial Plot for Sale (Adithi's listing) yet."
    );
    expect(none.links).toEqual([
      {
        label: 'Open Prime Corner Commercial Plot for Sale',
        subtitle: 'PROP-1023',
        navigateTo: `/inventory?propertyId=${PROPERTY_ID}`,
      },
    ]);

    const missing = buildPropertyInterestAnswer(query({ ownerName: 'Zara' }), {
      properties: [],
      contacts: [],
      matches: [],
      total: 0,
    });
    expect(missing.reply).toContain("I couldn't find a listing owned by Zara");
    expect(missing.links).toEqual([
      { label: 'Open Inventory', navigateTo: '/inventory' },
    ]);
  });

  it('[CPL-004] names the listing on each line when an owner has several', () => {
    const second = {
      ...property,
      id: '44444444-4444-4444-8444-444444444444',
      code: 'PROP-1050',
      title: 'Lake View Villa',
    };
    const { reply } = buildPropertyInterestAnswer(query(), {
      properties: [property, second],
      contacts: [],
      matches: [
        match(),
        match({
          propertyId: second.id,
          propertyCode: 'PROP-1050',
          propertyTitle: 'Lake View Villa',
          label: 'Suresh',
        }),
      ],
      total: 2,
    });
    expect(reply).toContain(
      "2 contacts showed interest in Adithi's 2 listings:"
    );
    expect(reply).toContain(
      '• Suresh — Buyer · Enquired · 2 views · PROP-1050 · 8 Oct'
    );
  });

  it('[CPL-004] answers the reverse question with listing links and the contact', () => {
    const { reply, links } = buildPropertyInterestAnswer(
      query({
        direction: 'properties',
        ownerName: null,
        contactName: 'Ramesh',
        signal: 'enquired',
      }),
      {
        properties: [],
        contacts: [
          { id: CONTACT_ID, label: 'Ramesh', classification: 'Buyer' },
        ],
        matches: [match()],
        total: 1,
      }
    );
    expect(reply).toBe(
      [
        'Ramesh enquired about 1 listing:',
        '• Prime Corner Commercial Plot for Sale — PROP-1023 · Enquired · 2 views · 8 Oct',
        '',
        'Tap a listing to open it.',
      ].join('\n')
    );
    expect(links).toEqual([
      {
        label: 'Prime Corner Commercial Plot for Sale',
        subtitle: 'PROP-1023 · Enquired · 2 views',
        navigateTo: `/inventory?propertyId=${PROPERTY_ID}`,
      },
      {
        label: 'Open Ramesh',
        subtitle: 'Buyer',
        navigateTo: `/contacts?contactId=${CONTACT_ID}`,
      },
    ]);
  });

  it('[CPL-004] describes every signal a contact left on a listing', () => {
    expect(
      interestReasonLabel(
        match({
          shortlisted: true,
          visited: true,
          liked: true,
          journeyStage: 'Site visit',
          journeyStatus: 'active',
        })
      )
    ).toBe(
      'Enquired · 2 views · Shortlisted · Site visit · Liked · At Site visit'
    );
    expect(
      interestReasonLabel(
        match({ enquired: false, viewsCount: 0, interested: true })
      )
    ).toBe('Said interested');
  });
});

describe('listing names and portal activity in plain words', () => {
  it.each([
    ['Show contacts interested in Duo City South', 'Duo City South', 'any'],
    [
      'Which contacts are interested in DLF City South?',
      'DLF City South',
      'any',
    ],
    ['Who enquired about Duo City South?', 'Duo City South', 'enquired'],
    ['List buyers for Duo City South property', 'Duo City South', 'any'],
    ['who is interested in the Duo City South plot', 'Duo City South', 'any'],
    [
      'Show me the audience for Duo South County layout',
      'Duo South County layout',
      'any',
    ],
  ])('[CPL-004] reads the listing named in "%s"', (message, probe, signal) => {
    const parsed = parsePropertyInterestQuestion(message, [], NOW);
    expect(parsed).toMatchObject({
      direction: 'contacts',
      propertyProbe: probe,
      signal,
      across: false,
      loose: true,
    });
  });

  it.each([
    'buyers interested in JP Nagar',
    'contacts interested in HSR',
    'buyers interested in Electronic City',
    'buyers interested in 3 BHK in HSR Layout',
    'buyers for villas',
  ])(
    '[CPL-004] leaves the area or buyer need in "%s" to the preference search',
    (message) => {
      expect(parsePropertyInterestQuestion(message, [], NOW)).toBeNull();
    }
  );

  it.each([
    "Can you list out all the contacts who are more actively looking for properties let's say on my portal aryavartharealty.com or real.com for last 24 hours?",
    'I wanted to have a list of all contacts who were active on my portal for last 24 hrs',
  ])(
    '[CPL-004] reads "%s" as showcase views across every listing in the last 24 hours',
    (message) => {
      expect(parsePropertyInterestQuestion(message, [], NOW)).toMatchObject({
        direction: 'contacts',
        propertyProbe: null,
        signal: 'viewed',
        since: '2026-10-09T06:00:00.000Z',
        sinceLabel: 'in the last 24 hours',
        across: true,
        portal: true,
      });
    }
  );

  it.each([
    "Which leads visited Adithi's site this week?",
    'Which contacts came for a site visit this week',
    'Who visited the site PROP-0042',
    'Buyers looking for a site in Whitefield',
  ])('[CPL-004] does not read "%s" as portal activity', (message) => {
    expect(parsePropertyInterestQuestion(message, [], NOW)?.portal).toBeFalsy();
  });

  it.each([
    ['Which contacts visited PROP-123 on my portal today?', 'PROP-123'],
    [
      'Which buyers visited "Duo City South" on the showcase this week?',
      'Duo City South',
    ],
    ['contacts who visited Duo City South on our website', 'Duo City South'],
  ])(
    '[CPL-004] keeps the listing named in portal question "%s"',
    (message, probe) => {
      const parsed = parsePropertyInterestQuestion(message, [], NOW);
      expect(parsed?.portal).toBeFalsy();
      expect(parsed?.across).toBe(false);
      expect(parsed?.propertyProbe).toBe(probe);
    }
  );

  it('[CPL-004] leaves a buyer need on the website to the preference search', () => {
    expect(
      parsePropertyInterestQuestion(
        'leads looking for 3 BHK in HSR on our website',
        [],
        NOW
      )?.portal
    ).toBeFalsy();
  });

  it.each([
    'Any activity from leads on our website today?',
    'Who visited on our showcase today',
    'Any activity from leads on aryavartharealty.com or real.com today?',
    'Any activity from leads on our web site today?',
    'Any activity from leads on the property portal today?',
  ])('[CPL-004] reads "%s" as portal activity', (message) => {
    expect(parsePropertyInterestQuestion(message, [], NOW)).toMatchObject({
      portal: true,
      across: true,
      propertyProbe: null,
    });
  });

  it('[CPL-004] reads a one-hour window for portal activity', () => {
    expect(
      parsePropertyInterestQuestion(
        'contacts active on my portal in the last 1 hour',
        [],
        NOW
      )
    ).toMatchObject({
      sinceLabel: 'in the last hour',
      since: new Date(NOW.getTime() - 60 * 60 * 1000).toISOString(),
      portal: true,
    });
  });

  it('[CPL-004] keeps the window the member gave for portal activity', () => {
    expect(
      parsePropertyInterestQuestion('who visited my website today', [], NOW)
    ).toMatchObject({ sinceLabel: 'today', portal: true, across: true });
  });

  it.each([
    ['not DLF City South I asked for D O D U O City South', 'DODUO City South'],
    ['Can you try again DO City South?', 'DO City South'],
    ['What about Prestige Lakeside?', 'Prestige Lakeside'],
  ])(
    '[CPL-004] re-asks the earlier interest question for the name in "%s"',
    (message, probe) => {
      expect(
        parsePropertyInterestRetry(
          message,
          ['Which contacts enquired about DLF City South this week?', message],
          NOW
        )
      ).toMatchObject({
        direction: 'contacts',
        propertyProbe: probe,
        signal: 'enquired',
        sinceLabel: 'this week',
        loose: true,
      });
    }
  );

  it('[CPL-004] does not treat a correction as a retry without an earlier interest question', () => {
    expect(
      parsePropertyInterestRetry('Can you try again DO City South?', [
        'How do I add a listing?',
      ])
    ).toBeNull();
    expect(
      parsePropertyInterestRetry('thanks', ['Who enquired about PROP-12?'])
    ).toBeNull();
  });

  it.each([
    'List me out all the buyers of the project Meridian Park. Thank you.',
    'Show all buyers of Meridian Park. Thanks',
    'list every lead for the Meridian Park project please',
    'All buyers for the property Meridian Park, thank you so much!',
  ])(
    '[CPL-004] reads the project named in "%s" and asks for the full list',
    (message) => {
      expect(parsePropertyInterestQuestion(message, [], NOW)).toMatchObject({
        direction: 'contacts',
        propertyProbe: 'Meridian Park',
        loose: true,
        full: true,
      });
    }
  );

  it.each([
    'List all contacts active on my website this week',
    'List every contact who visited Duo City South on our website',
  ])(
    '[CPL-004] asks for the full list on the showcase question "%s"',
    (message) => {
      expect(parsePropertyInterestQuestion(message, [], NOW)).toMatchObject({
        direction: 'contacts',
        signal: 'viewed',
        full: true,
      });
    }
  );

  it('[CPL-004] keeps the short list when the member did not ask for everyone', () => {
    expect(
      parsePropertyInterestQuestion('Buyers for Meridian Park', [], NOW)?.full
    ).toBeUndefined();
  });

  it('[CPL-004] names the project, not the first owner, when a name matches several listings', () => {
    const query = parsePropertyInterestQuestion(
      'List all the buyers of the project Meridian Park',
      [],
      NOW
    )!;
    const { reply } = buildPropertyInterestAnswer(query, {
      properties: [
        { id: 'p1', title: 'Flat A', code: 'PROP-1', ownerName: 'Ramesh' },
        { id: 'p2', title: 'Flat B', code: 'PROP-2', ownerName: 'Suresh' },
      ],
      contacts: [],
      matches: [],
      total: 0,
    });
    expect(reply).toContain('the 2 listings matching "Meridian Park"');
    expect(reply).not.toContain('Ramesh');
  });

  it('[CPL-004] says when it used the closest listing', () => {
    const { reply } = buildPropertyInterestAnswer(
      query({ ownerName: null, propertyProbe: 'DLF City South' }),
      {
        properties: [
          {
            id: PROPERTY_ID,
            title: 'Duo South County plot',
            code: 'PROP-2888',
            ownerName: null,
          },
        ],
        contacts: [],
        matches: [],
        total: 0,
        closest: true,
      }
    );
    expect(reply.split('\n')[0]).toBe(
      'Nothing is named exactly "DLF City South", so here is the closest match.'
    );
  });

  it('[CPL-004] offers Pulse beside showcase activity for everyone who visited', () => {
    const parsed = parsePropertyInterestQuestion(
      'contacts active on my portal for last 24 hrs',
      [],
      NOW
    )!;
    const { reply, links } = buildPropertyInterestAnswer(parsed, {
      properties: [],
      contacts: [],
      matches: [],
      total: 0,
    });
    expect(reply).toBe(
      'No contact has viewed listings on your showcase in the last 24 hours yet.'
    );
    expect(links[0]).toMatchObject({
      label: 'Open Pulse',
      navigateTo: '/pulse',
    });
  });
});
