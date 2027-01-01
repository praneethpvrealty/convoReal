import { describe, expect, it } from 'vitest';
import {
  buildGreetingAnswer,
  buildLiveGreeting,
  greetingHref,
  readGreetingRequest,
  readModelGreeting,
} from './greeting-request';

const NOW = new Date('2026-12-31T07:07:00Z');

const read = (message: string) => {
  const request = readGreetingRequest(message);
  return request && [request.occasion?.id ?? null, request.start];
};

describe('readGreetingRequest', () => {
  it.each([
    [
      'Can you create a New Year Happy New Year card which we need to send it to my clients? This has to be from our Aryavarta Aryavarta Realty banner.',
      'new_year',
    ],
    ['Create a New Year card for my clients', 'new_year'],
    ['make a happy new year banner with our logo', 'new_year'],
    ['Design a Diwali greeting for our customers', 'diwali'],
    ['please prepare Pongal wishes for all my contacts', 'makar_sankranti'],
    ['I need a Christmas card for my clients', 'christmas'],
    ['write a New Year message to all my clients', 'new_year'],
    ['Create a New Year card for clients who bought from us', 'new_year'],
  ])('[CPL-054] starts composing for "%s"', (message, occasion) => {
    expect(read(message)).toEqual([occasion, 'compose']);
  });

  it.each([
    ['Send New Year wishes to all my clients', ['new_year', 'pick']],
    ['Wish all my clients a happy new year', ['new_year', 'pick']],
    ['Send the New Year card to my clients', ['new_year', 'saved']],
    ['Send my saved Diwali greeting to all buyers', ['diwali', 'saved']],
    ['Create a festive card for our clients', [null, 'pick']],
    ['Make a Karwa Chauth greeting card', [null, 'pick']],
  ])(
    '[CPL-054] opens Greetings without composing for "%s"',
    (message, want) => {
      expect(read(message)).toEqual(want);
    }
  );

  it.each([
    'How do I send a Diwali greeting?',
    'Who got my New Year card?',
    'Did the New Year greeting get delivered?',
    'Can you tell me how to make a New Year card?',
    'Create a report on who opened my New Year card',
    'Create a New Year offer banner for my villa listing',
    'Make a New Year poster for the Indiranagar flat',
    'Create a visiting card for me',
    'Create a birthday card for Ramesh',
    'Remind me to send New Year wishes tomorrow at 9 am',
    'Create a task to send New Year cards',
    'Write a New Year message to Ramesh',
    'Send New Year wishes to Ramesh',
    'Show my clients in Whitefield',
    'Create a new contact Holi Mehta 9876543210',
    'Send the brochure to my clients',
  ])('[CPL-054] leaves "%s" to the rest of the Helper', (message) => {
    expect(read(message)).toBeNull();
  });

  it('[CPL-054] leaves a message about a selected listing alone', () => {
    expect(
      readGreetingRequest('Create a New Year card for this', [
        { kind: 'property', id: 'p1', label: 'Villa' },
      ])
    ).toBeNull();
  });
});

describe('readModelGreeting', () => {
  it('[CPL-054] composes only for a known occasion the member asked to have made', () => {
    expect(
      readModelGreeting({ occasion: 'new_year', create: true }, true)
    ).toMatchObject({ occasion: { id: 'new_year' }, start: 'compose' });
    expect(
      readModelGreeting({ occasion: 'new_year', create: true }, false).start
    ).toBe('pick');
    expect(readModelGreeting({ occasion: 'new_year' }, true).start).toBe(
      'pick'
    );
    expect(
      readModelGreeting({ occasion: 'made_up', create: true }, true)
    ).toEqual({ occasion: null, start: 'pick' });
  });
});

describe('greeting destinations', () => {
  const request = readGreetingRequest('Create a New Year card for my clients')!;

  it('[CPL-054] opens the composer on the occasion', () => {
    expect(greetingHref(request, NOW)).toBe(
      `/broadcasts?tab=greetings&greeting=new_year&copilotAction=live-${NOW.getTime().toString(36)}`
    );
    expect(greetingHref({ occasion: null, start: 'pick' }, NOW)).toContain(
      'greeting=new&'
    );
    expect(greetingHref({ ...request, start: 'saved' }, NOW)).toBe(
      '/broadcasts?tab=greetings'
    );
  });

  it('[CPL-054] says what it costs and that nothing is sent', () => {
    const live = buildLiveGreeting(request, NOW);
    expect(live.title).toBe('New Year greeting card');
    expect(live.summary).toContain('composing your New Year greeting now');
    expect(live.summary).toContain('10 credits');
    expect(live.notes).toEqual(['Nothing is sent until you press Send.']);
    expect(live.share).toMatchObject({ screen: 'Greetings', compose: true });
    expect(
      buildLiveGreeting({ ...request, start: 'pick' }, NOW).share
    ).not.toHaveProperty('compose');
  });

  it('[CPL-054] answers in chat with a way to the composer', () => {
    const answer = buildGreetingAnswer(request, NOW);
    expect(answer.reply).toContain('10 credits');
    expect(answer.reply).toContain('Nothing is sent before that.');
    expect(answer.links).toEqual([
      {
        label: 'Create the New Year greeting',
        navigateTo: greetingHref(request, NOW),
      },
    ]);
  });
});
