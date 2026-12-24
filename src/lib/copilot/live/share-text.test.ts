import { describe, expect, it } from 'vitest';
import type { LiveResult } from './protocol';
import {
  LIVE_SHARE_LINKS_FAILED,
  LIVE_SHARE_MAX_LISTINGS,
  LIVE_SHARE_NOT_ALLOWED,
  liveShareFailure,
  liveResultToShareText,
  liveShareListingIds,
  readLiveShareLinks,
  readLiveShareListingIds,
} from './share-text';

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
  links: {
    [A]: 'https://acme.convoreal.com/?property_id=PROP-2053&s=share-1',
    [B]: 'https://acme.convoreal.com/?property_id=PROP-3011&s=share-1',
  },
  allUrl: 'https://acme.convoreal.com/?s=share-1',
};

describe('the message a shared Live result goes out as', () => {
  it('[CPL-037] puts each listing on its own numbered block with its link', () => {
    expect(liveResultToShareText(listings, links)).toBe(
      [
        '🏡 *Commercial properties in ₹5 Cr – ₹10 Cr range*',
        '',
        '*Rent yielding buildings*',
        '',
        '1. *Rent yielding Commercial building at Mangamapalya*',
        'PROP-2053 · Available · ₹5.4 Cr · Mangamapalya',
        'https://acme.convoreal.com/?property_id=PROP-2053&s=share-1',
        '',
        '*Commercial plots*',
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

  it('[CPL-037] leaves out what the card says to the member alone', () => {
    const text = liveResultToShareText(listings, links);
    expect(text).not.toContain('Only the 100 most recent');
    expect(text).not.toContain('explicitly states');
    expect(text).not.toContain('Found 3');
    expect(text).not.toContain('more');
  });

  it('[CPL-037] gives no page for all when only one listing has a link', () => {
    const text = liveResultToShareText(listings, {
      links: { [A]: links.links[A] },
      allUrl: links.allUrl,
    });
    expect(text).toContain(links.links[A]);
    expect(text).not.toContain('on one page');
  });

  it('[CPL-037] says nothing of a listing without a public page, nor a heading left with none', () => {
    const text = liveResultToShareText(listings, {
      links: { [B]: links.links[B] },
      allUrl: null,
    });
    expect(text).toBe(
      [
        '🏡 *Commercial properties in ₹5 Cr – ₹10 Cr range*',
        '',
        '*Commercial plots*',
        '',
        '1. *60×40 Semi-Commercial Plot in BTM 4th Stage*',
        'PROP-3011 · Available · ₹5.28 Cr · Vijaya Bank Layout',
        'https://acme.convoreal.com/?property_id=PROP-3011&s=share-1',
      ].join('\n')
    );
  });

  it('[CPL-037] leaves the people on the card out of a message about listings', () => {
    const text = liveResultToShareText(
      {
        title: 'Share the building',
        groups: [
          listings.groups[0],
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
        notes: [],
      },
      links
    );
    expect(text).toContain(links.links[A]);
    expect(text).not.toContain('Asha');
    expect(text).not.toContain('Who gets it');
    expect(text).not.toContain('₹6 Cr');
  });

  it('[CPL-037] has no message at all when no listing has a public page or no links were read', () => {
    expect(liveResultToShareText(listings, { links: {}, allUrl: null })).toBe(
      ''
    );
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
  it('[CPL-037] keeps only https links for listing ids', () => {
    expect(
      readLiveShareLinks({
        data: {
          shareId: 'share-1',
          allUrl: 'https://acme.convoreal.com/?s=share-1',
          links: {
            [A.toUpperCase()]: 'https://acme.convoreal.com/?property_id=PROP-1',
            [B]: 'javascript:alert(1)',
            nope: 'https://acme.convoreal.com/',
          },
        },
      })
    ).toEqual({
      links: { [A]: 'https://acme.convoreal.com/?property_id=PROP-1' },
      allUrl: 'https://acme.convoreal.com/?s=share-1',
    });
    expect(readLiveShareLinks({ error: 'no' })).toBeNull();
    expect(readLiveShareLinks({ data: { links: null } })).toBeNull();
    expect(
      readLiveShareLinks({ data: { links: {}, allUrl: 'http://x' } })
    ).toEqual({ links: {}, allUrl: null });
  });
});
