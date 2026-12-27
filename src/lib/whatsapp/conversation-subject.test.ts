import { describe, expect, it } from 'vitest';
import {
  CONVERSATION_SUBJECT_WINDOW_MS,
  pickConversationSubject,
} from './conversation-subject';
import {
  refersToConversationSubject,
  resolvePropertyReference,
  type PropertyInterestCandidate,
} from './property-interest';

const NOW = Date.parse('2026-12-17T02:06:54Z');
const SINCE = NOW - CONVERSATION_SUBJECT_WINDOW_MS;
const BATCH = '2026-12-17T02:03:10.736Z';
const LOCATION_REQUEST = '2026-12-17T02:05:18.756Z';

function listing(
  id: string,
  code: string,
  title: string,
  sublocality: string
): PropertyInterestCandidate {
  return {
    id,
    title,
    property_code: code,
    status: 'Available',
    is_published: true,
    land_area: null,
    land_area_unit: null,
    area_sqft: null,
    area_unit: null,
    sublocality,
    locality_canonical: null,
    location: null,
    project: null,
    tags: null,
  } as unknown as PropertyInterestCandidate;
}

const listings = [
  listing(
    'p-2680',
    'PROP-2680',
    'Commercial Building for Sale at Sector 4, HSR Layout',
    'HSR Layout'
  ),
  listing(
    'p-2813',
    'PROP-2813',
    'Commercial Property in Jayanagar 4th Block',
    'Jayanagar 4th Block'
  ),
  listing(
    'p-1766',
    'PROP-1766',
    'Commercial Plot for Sale in Jayanagar 7th Block, Bangalore',
    'Jayanagar 7th Block'
  ),
];

const batchShares = ['p-2813', 'p-1099', 'p-1766'].map((property_id) => ({
  property_id,
  created_at: BATCH,
  last_shared_at: BATCH,
}));

describe('[INB-062] pickConversationSubject', () => {
  it('takes a showcase location request made after a batch of matches', () => {
    expect(
      pickConversationSubject(
        batchShares,
        [{ property_id: 'p-2680', created_at: LOCATION_REQUEST }],
        SINCE
      )
    ).toBe('p-2680');
  });

  it('takes a single listing shared after the location request', () => {
    expect(
      pickConversationSubject(
        [
          ...batchShares,
          {
            property_id: 'p-2813',
            created_at: BATCH,
            last_shared_at: '2026-12-17T02:06:00Z',
          },
        ],
        [{ property_id: 'p-2680', created_at: LOCATION_REQUEST }],
        SINCE
      )
    ).toBe('p-2813');
  });

  it('names no subject when the newest event shared several listings', () => {
    expect(pickConversationSubject(batchShares, [], SINCE)).toBeNull();
  });

  it('treats listings shared one write at a time as one batch', () => {
    const looped = ['p-2813', 'p-1766', 'p-1099', 'p-2680'].map(
      (property_id, index) => {
        const at = new Date(Date.parse(BATCH) + index * 40).toISOString();
        return { property_id, created_at: at, last_shared_at: at };
      }
    );
    expect(pickConversationSubject(looped, [], SINCE)).toBeNull();
  });

  it('treats an alert batch sent one listing every few seconds as one batch', () => {
    const paced = ['p-2813', 'p-1766', 'p-1099', 'p-2680'].map(
      (property_id, index) => {
        const at = new Date(Date.parse(BATCH) + index * 9000).toISOString();
        return { property_id, created_at: at, last_shared_at: at };
      }
    );
    expect(pickConversationSubject(paced, [], SINCE)).toBeNull();
  });

  it('takes a single share that follows an earlier batch after a pause', () => {
    expect(
      pickConversationSubject(
        [
          ...batchShares,
          {
            property_id: 'p-2680',
            created_at: '2026-12-17T02:06:30Z',
            last_shared_at: '2026-12-17T02:06:30Z',
          },
        ],
        [],
        SINCE
      )
    ).toBe('p-2680');
  });

  it('keeps one listing that was shared and requested moments apart', () => {
    expect(
      pickConversationSubject(
        [
          {
            property_id: 'p-2680',
            created_at: '2026-12-17T02:05:20Z',
            last_shared_at: '2026-12-17T02:05:20Z',
          },
        ],
        [{ property_id: 'p-2680', created_at: LOCATION_REQUEST }],
        SINCE
      )
    ).toBe('p-2680');
  });

  it('ignores events older than the window', () => {
    expect(
      pickConversationSubject(
        [],
        [{ property_id: 'p-2680', created_at: '2026-12-16T20:00:00Z' }],
        SINCE
      )
    ).toBeNull();
  });
});

describe('[INB-062] a deictic reply after a location request', () => {
  const text = 'Please send me the details of this property';

  it('is recognised as referring to the conversation subject', () => {
    expect(refersToConversationSubject(text)).toBe(true);
    expect(refersToConversationSubject('Current rent?')).toBe(false);
  });

  it('resolves to the listing the buyer just asked about', () => {
    const subject = pickConversationSubject(
      batchShares,
      [{ property_id: 'p-2680', created_at: LOCATION_REQUEST }],
      SINCE
    );
    const resolution = resolvePropertyReference(text, listings, subject);
    expect(resolution).toMatchObject({
      kind: 'match',
      matchedBy: 'context',
      property: { property_code: 'PROP-2680' },
    });
  });
});
