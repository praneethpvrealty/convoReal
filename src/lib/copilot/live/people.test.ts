import { describe, expect, it } from 'vitest';
import {
  LIVE_LEFT_HEADING,
  LIVE_LIMITED_HEADING,
  LIVE_TICKED_HEADING,
  LIVE_UNTICKED_HEADING,
  livePeopleGroups,
  readLiveAudience,
  readLiveListRoles,
  sortLivePeople,
  type LivePerson,
  type LivePersonSource,
} from './people';

const BUYERS = ['Buyer', 'Owner & Buyer'];
const OWNERS = ['Owner', 'Seller', 'Owner & Buyer'];

function person(id: string, over: Partial<LivePerson> = {}): LivePerson {
  return {
    id,
    name: `Person ${id}`,
    phone: '+919800000001',
    role: 'Buyer',
    doNotContact: false,
    saidStop: false,
    updatesOff: false,
    closed: false,
    turnedDown: false,
    bulkOnly: false,
    namedIn: [],
    ...over,
  };
}

const words: LivePersonSource = {
  reason: 'Matched words in requirement',
  strength: 'words',
  text: 'Meridian Park',
};
const enquired: LivePersonSource = {
  reason: 'Enquired · Flat in Meridian Park',
  strength: 'strong',
};

function sort(
  rows: Array<[LivePerson, LivePersonSource]>,
  message = 'Send a message to all the buyers of Meridian Park',
  engaged = false
) {
  return sortLivePeople({
    people: rows.map(([entry]) => entry),
    sources: new Map(rows.map(([entry, source]) => [entry.id, source])),
    audience: readLiveAudience(message),
    message,
    engaged,
  });
}

const names = (items: Array<{ label: string }>) =>
  items.map((item) => item.label);

describe('a person WhatsApp is limiting', () => {
  it('[CPL-045] can be ticked under the marketing limit but never starts ticked, even when named', () => {
    const sorted = sort(
      [
        [
          person('1', { name: 'Tarini Rao' }),
          {
            reason: 'WhatsApp marketing limit until 26 Dec, 10:00 am',
            strength: 'strong',
            warning: 'Only if they are expecting it.',
          },
        ],
        [
          person('2', { doNotContact: true }),
          { reason: 'Limit', strength: 'strong', warning: 'Careful.' },
        ],
      ],
      'Message Tarini and the buyers of Meridian Park'
    );
    expect(sorted.ticked).toEqual([]);
    expect(sorted.limited).toEqual([
      expect.objectContaining({
        label: 'Tarini Rao',
        tick: false,
        warning: 'Only if they are expecting it.',
      }),
    ]);
    expect(names(sorted.left)).toEqual(['Person 2']);
    expect(livePeopleGroups(sorted).map(({ heading }) => heading)).toEqual([
      LIVE_LIMITED_HEADING,
      LIVE_LEFT_HEADING,
    ]);
  });

  it('[CPL-049] says the role once on a row that already names it', () => {
    const sorted = sort(
      [
        [
          person('1'),
          { reason: 'Buyer · Viewed 3 times · Buyer', strength: 'strong' },
        ],
      ],
      'Message the buyers of Meridian Park'
    );
    expect(sorted.ticked[0].subtitle).toBe('Buyer · Viewed 3 times');
  });

  it('[CPL-045] is left out while the business number is retrying and cannot be ticked, even when named', () => {
    const limited: LivePersonSource = {
      reason: 'WhatsApp rate limit, the business number is retrying',
      strength: 'strong',
      blocked: 'limit',
    };
    const sorted = sort(
      [
        [person('1', { name: 'Tarini Rao' }), limited],
        [person('2'), enquired],
      ],
      'Message Tarini and the buyers of Meridian Park'
    );
    expect(names(sorted.ticked)).toEqual(['Person 2']);
    expect(sorted.left).toEqual([
      expect.objectContaining({
        label: 'Tarini Rao',
        subtitle:
          'Buyer · WhatsApp rate limit, the business number is retrying',
      }),
    ]);
    expect(sorted.left[0].tick).toBeUndefined();
    expect(sorted.leftOut).toBe('I left out 1 waiting for a WhatsApp retry.');
  });

  it('[CPL-045] is left out the same way when WhatsApp gave no reason', () => {
    const sorted = sort(
      [
        [
          person('1', { name: 'Tarini Rao' }),
          {
            reason: 'WhatsApp gave no reason it did not arrive',
            strength: 'strong',
            blocked: 'unknown',
          },
        ],
      ],
      'Message Tarini and the buyers of Meridian Park'
    );
    expect(sorted.ticked).toEqual([]);
    expect(sorted.left).toEqual([
      expect.objectContaining({
        subtitle: 'Buyer · WhatsApp gave no reason it did not arrive',
      }),
    ]);
    expect(sorted.left[0].tick).toBeUndefined();
    expect(sorted.leftOut).toBe(
      'I left out 1 whose message failed with no reason given.'
    );
  });
});

describe('readLiveAudience', () => {
  it.each([
    [
      'Send a message to all the buyers of Meridian Park that the Harbour View owner has agreed to sell',
      { only: BUYERS },
    ],
    ['Send this to buyers of Meridian Park, not the agents', { only: BUYERS }],
    ['Send the builder floor details to the buyers', { only: BUYERS }],
    [
      'Send a message for the Meridian Park buyers about the seller’s price drop',
      { only: BUYERS },
    ],
    ['Tell the agents we have a new plot', { only: ['Agent'] }],
    ['Inform all owners that buyers are looking', { only: OWNERS }],
    [
      'Send message to buyers and agents of Meridian Park',
      { only: [...BUYERS, 'Agent'] },
    ],
    [
      'Message everyone who enquired about Duo City except agents',
      { not: ['Agent'] },
    ],
    [
      'Broadcast to clients interested in Sarjapur plots',
      { not: ['Agent', 'Developer'] },
    ],
    ['Message everyone about the owner meeting', null],
    ['Message them the owner agreed', null],
  ])('[CPL-041] reads who the message is for: %s', (message, expected) => {
    expect(readLiveAudience(message)).toEqual(expected);
  });

  it('[CPL-041] reads the role a list question asks about, not one mentioned in passing', () => {
    expect(readLiveListRoles('Which agents viewed the villa')).toEqual([
      'Agent',
    ]);
    expect(readLiveListRoles('List the buyers of Meridian Park')).toEqual(
      BUYERS
    );
    expect(
      readLiveListRoles('Which contacts enquired from the owner Ravi')
    ).toEqual([]);
  });
});

describe('sortLivePeople', () => {
  it('[CPL-041] keeps only the role asked for and says how many of each other role it left out', () => {
    const sorted = sort([
      [person('a'), enquired],
      [person('b', { role: 'Owner & Buyer' }), enquired],
      [person('c', { role: 'Agent' }), enquired],
      [person('d', { role: 'Agent' }), words],
      [person('e', { role: 'Owner' }), words],
    ]);
    expect(names(sorted.ticked)).toEqual(['Person a', 'Person b']);
    expect(names(sorted.left)).toEqual(['Person c', 'Person d', 'Person e']);
    expect(sorted.leftOut).toBe('I left out 2 agents and 1 owner.');
    expect(sorted.left[0]).toEqual({
      label: 'Person c',
      subtitle: 'Agent · Enquired · Flat in Meridian Park',
      navigateTo: '/contacts?contactId=c',
      ref: { entity: 'contacts', id: 'c' },
    });
  });

  it('[CPL-042] leaves out someone whose only link is a bulk portal import', () => {
    const sorted = sort([
      [person('a', { bulkOnly: true }), words],
      [person('b', { bulkOnly: true, namedIn: ['requirement'] }), words],
    ]);
    expect(names(sorted.left)).toEqual(['Person a']);
    expect(sorted.left[0].subtitle).toBe(
      'Buyer · Known only from a bulk portal import'
    );
    expect(names(sorted.ticked)).toEqual(['Person b']);
  });

  it('[CPL-043] leaves out anyone who must not or cannot get it, even when the member names them', () => {
    const sorted = sort(
      [
        [person('a', { doNotContact: true }), enquired],
        [person('b', { saidStop: true }), enquired],
        [person('c', { updatesOff: true }), enquired],
        [person('d', { turnedDown: true }), enquired],
        [person('e', { closed: true }), enquired],
        [person('f', { phone: ' ' }), enquired],
        [person('g', { name: 'Tarini', doNotContact: true }), enquired],
      ],
      'Send a message to the buyers and Tarini'
    );
    expect(sorted.ticked).toEqual([]);
    expect(sorted.unticked).toEqual([]);
    expect(sorted.left.map((item) => item.subtitle)).toEqual([
      'Buyer · Marked Do not contact',
      'Buyer · Asked to stop messages',
      'Buyer · Turned updates off',
      'Buyer · Said not interested',
      'Buyer · Closed or archived',
      'Buyer · No phone number',
      'Buyer · Marked Do not contact',
    ]);
    expect(sorted.leftOut).toBe(
      'I left out 2 marked Do not contact, 1 who asked to stop messages, 1 who turned updates off, 1 who said not interested, 1 closed or archived and 1 with no phone number.'
    );
  });

  it('[CPL-043] starts weak matches unticked, with the reason on the row', () => {
    const rows: Array<[LivePerson, LivePersonSource]> = [
      [person('a', { namedIn: ['requirement', 'note'] }), words],
      [person('b', { namedIn: ['project'] }), words],
      [person('c', { namedIn: ['area'] }), words],
      [person('d', { namedIn: ['note'] }), words],
      [person('e'), words],
      [
        person('f'),
        { reason: 'You shared it, no reply yet', strength: 'weak' },
      ],
    ];
    const alone = sort(rows);
    expect(names(alone.ticked)).toEqual(['Person a', 'Person b', 'Person c']);
    expect(alone.ticked[0]).toMatchObject({
      subtitle: 'Buyer · Requirement mentions “Meridian Park”',
      tick: true,
    });
    expect(alone.unticked.map((item) => item.subtitle)).toEqual([
      'Buyer · Only a note mentions “Meridian Park”',
      'Buyer · Matched words in requirement',
      'Buyer · You shared it, no reply yet',
    ]);
    expect(alone.unticked.every((item) => item.tick === false)).toBe(true);

    const besideActivity = sort(rows, undefined, true);
    expect(names(besideActivity.ticked)).toEqual(['Person a', 'Person b']);
  });

  it('[CPL-043] ticks a person the member named, whatever their role', () => {
    const sorted = sort(
      [[person('a', { name: 'Kabir Anand', role: 'Agent' }), words]],
      'Send it to the buyers of Meridian Park and Kabir'
    );
    expect(names(sorted.ticked)).toEqual(['Kabir Anand']);
  });

  it('[CPL-043] groups everyone under ticked, weaker and left out', () => {
    const groups = livePeopleGroups(
      sort([
        [person('a'), enquired],
        [person('b'), words],
        [person('c', { role: 'Agent' }), enquired],
      ])
    );
    expect(groups.map((group) => group.heading)).toEqual([
      LIVE_TICKED_HEADING,
      LIVE_UNTICKED_HEADING,
      LIVE_LEFT_HEADING,
    ]);
  });
});
