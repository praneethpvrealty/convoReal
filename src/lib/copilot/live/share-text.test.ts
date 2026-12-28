import { describe, expect, it } from 'vitest';
import type { LiveResult } from './protocol';
import {
  LIVE_SHARE_BUYERS_ONLY,
  LIVE_SHARE_CHAT_LISTINGS,
  LIVE_SHARE_CONTACT_GONE,
  LIVE_SHARE_LINKS_FAILED,
  LIVE_SHARE_MAX_LISTINGS,
  LIVE_SHARE_NOT_ALLOWED,
  LIVE_SHARE_NOTHING_PUBLIC,
  LIVE_SHARE_RECORD_BATCH,
  liveShareChatUrl,
  liveShareFailure,
  liveResultToShareText,
  liveShareListingIds,
  liveShareNothing,
  liveSharePeopleWarning,
  liveShareReady,
  liveShareRecordBatches,
  readLiveShareContactId,
  readLiveShareLinks,
  readLiveShareListingIds,
} from './share-text';
import { DO_NOT_CONTACT_BLOCKED_MESSAGE } from '@/lib/contacts/do-not-contact';
import { MAX_SHARED_LISTINGS } from '@/lib/buyer/shared-listings';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const SOLD = '33333333-3333-4333-8333-333333333333';

const listings: LiveResult = {
  title: 'Commercial properties in ₹5 Cr – ₹10 Cr range',
  summary: 'Found 3 commercial properties priced between ₹5 Cr and ₹10 Cr.',
  text: 'PROP-2053 explicitly states it is rent yielding.',
  groups: [
    {
      heading: 'Rent yielding buildings',
      items: [
        {
          label: 'Rent yielding Commercial building at Mangamapalya',
          subtitle: 'PROP-2053 · Available · ₹5.4 Cr · Mangamapalya',
          ref: { entity: 'properties', id: A },
        },
      ],
    },
    {
      heading: 'Commercial plots',
      total: 40,
      items: [
        {
          label: '60×40 Semi-Commercial Plot in BTM 4th Stage',
          subtitle: 'PROP-3011 · Available · ₹5.28 Cr · Vijaya Bank Layout',
          ref: { entity: 'properties', id: B },
        },
        {
          label: 'Prime Commercial Site for Sale',
          subtitle: 'PROP-1645 · Sold · ₹9.6 Cr · JP Nagar 2nd Phase',
          ref: { entity: 'properties', id: SOLD },
        },
      ],
    },
  ],
  notes: [
    'Only the 100 most recent matches were checked, so this list may be incomplete. Add a detail to narrow it.',
  ],
};

const links = {
  listings: {
    [A]: {
      url: 'https://acme.convoreal.com/?property_id=PROP-2053&s=share-1',
      title: 'Commercial building at Mangamapalya',
      facts: 'PROP-2053 · Available · ₹5.40 Cr · Mangamapalya',
    },
    [B]: {
      url: 'https://acme.convoreal.com/?property_id=PROP-3011&s=share-1',
      title: '60×40 Semi-Commercial Plot in BTM 4th Stage',
      facts: 'PROP-3011 · Available · ₹5.28 Cr · Vijaya Bank Layout',
    },
  },
  allUrl: 'https://acme.convoreal.com/?s=share-1',
};

describe('the message a shared Live result goes out as', () => {
  it('[CPL-037] puts each listing on its own numbered block with its link', () => {
    expect(liveResultToShareText(listings, links)).toBe(
      [
        '🏡 *2 listings for you*',
        '',
        '1. *Commercial building at Mangamapalya*',
        'PROP-2053 · Available · ₹5.40 Cr · Mangamapalya',
        'https://acme.convoreal.com/?property_id=PROP-2053&s=share-1',
        '',
        '2. *60×40 Semi-Commercial Plot in BTM 4th Stage*',
        'PROP-3011 · Available · ₹5.28 Cr · Vijaya Bank Layout',
        'https://acme.convoreal.com/?property_id=PROP-3011&s=share-1',
        '',
        '📸 All 2 with photos on one page:',
        'https://acme.convoreal.com/?s=share-1',
      ].join('\n')
    );
  });

  it('[CPL-037] never uses the words of the card, which can name a client and what they did', () => {
    const text = liveResultToShareText(
      {
        title: '2 listings Asha Rao engaged with',
        summary: 'Asha Rao looked at 2 listings.',
        text: 'Asha Rao is negotiating on one.',
        groups: [
          {
            heading: 'Listings Asha Rao engaged with',
            items: [
              {
                label: 'Mangamapalya building, Asha’s pick',
                subtitle: '2 views · Dropped after Negotiation',
                ref: { entity: 'properties', id: A.toUpperCase() },
              },
            ],
          },
          {
            heading: 'Who gets it',
            items: [
              {
                label: 'Asha Rao',
                subtitle: 'Buyer · hot · up to ₹6 Cr',
                ref: { entity: 'contacts', id: B },
              },
            ],
          },
        ],
        notes: ['Asha Rao asked for a callback.'],
      },
      links
    );
    expect(text).toBe(
      [
        '🏡 *A listing for you*',
        '',
        '1. *Commercial building at Mangamapalya*',
        'PROP-2053 · Available · ₹5.40 Cr · Mangamapalya',
        'https://acme.convoreal.com/?property_id=PROP-2053&s=share-1',
      ].join('\n')
    );
  });

  it('[CPL-037] says nothing of a listing without a public page', () => {
    const text = liveResultToShareText(listings, links);
    expect(text).not.toContain('Prime Commercial Site');
    expect(text).not.toContain('PROP-1645');
  });

  it('[CPL-037] has no message at all when no listing has a public page or no links were read', () => {
    expect(
      liveResultToShareText(listings, { listings: {}, allUrl: null })
    ).toBe('');
    expect(liveResultToShareText(listings, null)).toBe('');
    expect(liveResultToShareText(listings)).toBe('');
  });

  it('[CPL-037] says a refusal is about access and anything else is worth another try', () => {
    expect(liveShareFailure(403)).toBe(LIVE_SHARE_NOT_ALLOWED);
    expect(liveShareFailure(500)).toBe(LIVE_SHARE_LINKS_FAILED);
    expect(liveShareFailure(429)).toBe(LIVE_SHARE_LINKS_FAILED);
  });

  it('[CPL-037] keeps a result with no listings as it reads on the card, with bold headings', () => {
    const buyers: LiveResult = {
      title: 'Buyers for JP Nagar',
      text: 'Two buyers match.',
      groups: [
        {
          heading: 'Buyers',
          total: 5,
          items: [
            {
              label: 'Asha Rao',
              subtitle: 'Budget ₹2 Cr',
              ref: { entity: 'contacts', id: A },
            },
            { label: 'Bala' },
          ],
        },
      ],
      notes: ['Nothing was sent.'],
    };
    expect(liveShareListingIds(buyers)).toEqual([]);
    expect(liveResultToShareText(buyers, null)).toBe(
      [
        '*Buyers for JP Nagar*',
        '',
        'Two buyers match.',
        '',
        '*Buyers*',
        '• Asha Rao — Budget ₹2 Cr',
        '• Bala',
        '…and 3 more',
        '',
        'Nothing was sent.',
      ].join('\n')
    );
  });

  it('[CPL-037] strips the bold marker from a title so it cannot break the formatting', () => {
    expect(
      liveResultToShareText({
        title: 'Plots * big ones',
        groups: [],
        notes: [],
      })
    ).toBe('*Plots big ones*');
  });
});

describe('the listings a shared result names', () => {
  it('[CPL-037] lists each listing once, in card order, and nothing else', () => {
    expect(liveShareListingIds(listings)).toEqual([A, B, SOLD]);
    expect(
      readLiveShareListingIds([A, A.toUpperCase(), 'PROP-1', 7, null, B])
    ).toEqual([A, B]);
    expect(readLiveShareListingIds('nope')).toEqual([]);
  });

  it('[CPL-037] stops at the cap', () => {
    const many = Array.from(
      { length: LIVE_SHARE_MAX_LISTINGS + 5 },
      (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
    );
    expect(readLiveShareListingIds(many)).toHaveLength(LIVE_SHARE_MAX_LISTINGS);
  });
});

describe('the link endpoint answer', () => {
  const words = { title: 'Plot', facts: 'PROP-1 · ₹1 Cr' };

  it('[CPL-037] keeps only listings with an id, an https link and a title', () => {
    expect(
      readLiveShareLinks({
        data: {
          shareId: 'share-1',
          allUrl: 'https://acme.convoreal.com/?s=share-1',
          links: {
            [A.toUpperCase()]: 'https://acme.convoreal.com/?property_id=PROP-1',
            [B]: 'javascript:alert(1)',
            [SOLD]: 'https://acme.convoreal.com/?property_id=PROP-3',
            nope: 'https://acme.convoreal.com/',
          },
          listings: { [A.toUpperCase()]: words, [B]: words, nope: words },
        },
      })
    ).toEqual({
      listings: {
        [A]: {
          url: 'https://acme.convoreal.com/?property_id=PROP-1',
          ...words,
        },
      },
      allUrl: 'https://acme.convoreal.com/?s=share-1',
      recipient: null,
      withheld: 0,
    });
    expect(
      readLiveShareLinks({
        data: { links: {}, listings: {}, allUrl: 'http://x' },
      })
    ).toEqual({ listings: {}, allUrl: null, recipient: null, withheld: 0 });
  });

  it('[CPL-037] reads an answer without the listings as a failure, so the card is never used instead', () => {
    expect(readLiveShareLinks({ error: 'no' })).toBeNull();
    expect(readLiveShareLinks({ data: { links: null } })).toBeNull();
    expect(
      readLiveShareLinks({
        data: { links: { [A]: 'https://acme.convoreal.com/' }, allUrl: null },
      })
    ).toBeNull();
  });
});

describe('[CPL-040] a share made for one person', () => {
  const divya = {
    id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    name: 'Divya',
    phone: '919000000001',
  };
  const id = (n: number) =>
    `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
  const many = (count: number) => ({
    result: {
      title: 'Plots',
      groups: [
        {
          items: Array.from({ length: count }, (_, n) => ({
            label: `Plot ${n}`,
            ref: { entity: 'properties' as const, id: id(n) },
          })),
        },
      ],
      notes: [],
    } as LiveResult,
    share: {
      listings: Object.fromEntries(
        Array.from({ length: count }, (_, n) => [
          id(n),
          {
            url: `https://acme.convoreal.com/?p=${n}`,
            title: `T${n}`,
            facts: '',
          },
        ])
      ),
      allUrl: 'https://acme.convoreal.com/?s=share-1',
    },
  });

  it('[CPL-040] greets them by name, and greets nobody when the record has no real name', () => {
    const named = liveResultToShareText(listings, {
      ...links,
      recipient: divya,
    });
    expect(named.startsWith('Hi Divya!\n\n🏡 *2 listings for you*')).toBe(true);
    const unnamed = liveResultToShareText(listings, {
      ...links,
      recipient: { ...divya, name: '' },
    });
    expect(unnamed.startsWith('🏡 *2 listings for you*')).toBe(true);
  });

  it('[CPL-040] keeps a long list short enough for a chat link and points to the page for the rest', () => {
    const { result, share } = many(14);
    const text = liveResultToShareText(result, { ...share, recipient: divya });
    expect(text).toContain(`${LIVE_SHARE_CHAT_LISTINGS}. *T9*`);
    expect(text).not.toContain('*T10*');
    expect(text).toContain('…and 4 more on the page below.');
    expect(text).toContain('*14 listings for you*');
    expect(text.endsWith(share.allUrl)).toBe(true);
    expect(liveResultToShareText(result, share)).toContain('14. *T13*');
  });

  it('[CPL-040] opens a chat only with a usable number', () => {
    const share = { ...links, recipient: divya };
    expect(liveShareChatUrl(share, 'Hi & bye')).toBe(
      'https://wa.me/919000000001?text=Hi%20%26%20bye'
    );
    expect(
      liveShareChatUrl({ ...share, recipient: { ...divya, phone: null } }, 'x')
    ).toBeNull();
    expect(liveShareChatUrl(links, 'x')).toBeNull();
  });

  it('[CPL-040] reads the person and the held back listings from the answer, and no malformed one', () => {
    const answer = (recipient: unknown, withheld?: unknown) =>
      readLiveShareLinks({
        data: { links: {}, listings: {}, recipient, withheld },
      });
    expect(answer(divya, 2)).toMatchObject({ recipient: divya, withheld: 2 });
    expect(answer({ ...divya, phone: '12' })?.recipient?.phone).toBeNull();
    expect(answer({ ...divya, id: 'nope' })?.recipient).toBeNull();
    expect(answer(undefined, 'x')).toMatchObject({
      recipient: null,
      withheld: 0,
    });
    expect(readLiveShareContactId(divya.id.toUpperCase())).toBe(divya.id);
    expect(readLiveShareContactId('1')).toBeNull();
  });

  it('[CPL-040] records every listing that went out, in batches the contact route takes', () => {
    expect(LIVE_SHARE_RECORD_BATCH).toBeLessThanOrEqual(MAX_SHARED_LISTINGS);
    const { share } = many(60);
    const batches = liveShareRecordBatches(share);
    expect(batches.map((batch) => batch.length)).toEqual([25, 25, 10]);
    expect(new Set(batches.flat()).size).toBe(60);
  });

  it('[CPL-040] says why nothing went out, and what was left out', () => {
    expect(liveShareFailure(404)).toBe(LIVE_SHARE_CONTACT_GONE);
    expect(liveShareFailure(409)).toBe(DO_NOT_CONTACT_BLOCKED_MESSAGE);
    expect(liveShareNothing({ listings: {}, withheld: 1 })).toBe(
      LIVE_SHARE_BUYERS_ONLY
    );
    expect(liveShareNothing({ listings: {} })).toBe(LIVE_SHARE_NOTHING_PUBLIC);
    const ready = liveShareReady({ ...links, recipient: divya, withheld: 1 });
    expect(ready).toContain('Ready for Divya.');
    expect(ready).toContain('Left out 1 buyers-only listing');
  });

  it('[CPL-048] warns before a result that names clients is shared, and not for listings', () => {
    const card = (entity: string) => ({
      title: 'Buyers',
      notes: [],
      groups: [{ items: [{ label: 'Asha', ref: { entity, id: 'c1' } }] }],
    });
    expect(liveSharePeopleWarning(card('contacts'))).toContain(
      '1 client record with names'
    );
    expect(liveSharePeopleWarning(card('deals'))).not.toBeNull();
    expect(liveSharePeopleWarning(card('properties'))).toBeNull();
  });
});
