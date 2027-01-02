import { describe, expect, it } from 'vitest';
import { PULSE_ENQUIRY_PAGE_SIZE, type PulseEnquiryRow } from './enquiries';
import {
  PULSE_SHORTLIST_EVENT_PAGE,
  describePulseEnquiryGroup,
  groupPulseShortlists,
  loadPulseShortlistEvents,
  pulseEnquiryGroupCode,
  pulseEnquiryGroupRows,
  pulseShortlistItemDetail,
  pulseShortlistItems,
  pulseShortlistSummary,
  pulseShortlistTarget,
  settlePulseArchive,
  type PulseShortlistEvent,
} from './shortlists';

const row = (over: Partial<PulseEnquiryRow>): PulseEnquiryRow => ({
  kind: 'shortlist',
  id: 'e1',
  occurred_at: '2027-01-01T03:00:00Z',
  contact_id: 'c1',
  contact_name: 'Asha Rao',
  contact_phone: null,
  property_id: 'p1',
  property_title: 'Plot A',
  property_code: 'PROP-1',
  detail: { action: 'add', session_key: 'abcd1234' },
  ...over,
});

const saved = (
  id: string,
  action: string,
  over: Record<string, unknown> = {}
): PulseShortlistEvent => ({
  id: `${id}-${action}`,
  created_at: '2027-01-01T03:00:00Z',
  metadata: { action },
  property: {
    id,
    title: `Plot ${id}`,
    property_code: `PROP-${id}`,
    price: 20000000,
    rent_per_month: null,
    status: 'Available',
    images: ['cover.jpg', 'second.jpg'],
    ...over,
  },
});

describe('[PLS-024] shortlists grouped by visitor', () => {
  it('makes one row per contact or guest session and leaves other kinds alone', () => {
    const groups = groupPulseShortlists([
      row({ id: 'a' }),
      row({ id: 'b', kind: 'rating' }),
      row({ id: 'c', contact_id: null, property_id: 'p3' }),
      row({ id: 'd', property_id: 'p2', detail: { session_key: 'other' } }),
      row({ id: 'e', kind: 'rating' }),
      row({ id: 'f', contact_id: null, property_id: 'p4' }),
      row({ id: 'g', contact_id: null, detail: {} }),
      row({ id: 'h', contact_id: null, detail: {} }),
    ]);
    expect(groups.map((group) => group.rows.map((r) => r.id))).toEqual([
      ['a', 'd'],
      ['b'],
      ['c', 'f'],
      ['e'],
      ['g'],
      ['h'],
    ]);
    expect(groups[0].key).toBe('shortlist:a');
  });

  it('names the properties once each and keeps the code only for a single one', () => {
    const describeRows = (...ids: string[]) => {
      const [group] = groupPulseShortlists(
        ids.map((id, i) =>
          row({
            id: `${id}${i}`,
            property_id: id,
            property_title: `Plot ${id}`,
          })
        )
      );
      return [describePulseEnquiryGroup(group), pulseEnquiryGroupCode(group)];
    };
    expect(describeRows('A', 'A')).toEqual(['Shortlisted Plot A.', 'PROP-1']);
    expect(describeRows('A', 'B')).toEqual([
      'Shortlisted 2 properties: Plot A and Plot B.',
      null,
    ]);
    expect(describeRows('A', 'B', 'C', 'D')[0]).toBe(
      'Shortlisted 4 properties: Plot A, Plot B and 2 more.'
    );
  });

  it('offers a shortlist to open only on a shortlist row', () => {
    expect(pulseShortlistTarget(row({}))).toEqual({
      contactId: 'c1',
      eventId: 'e1',
    });
    expect(pulseShortlistTarget(row({ kind: 'rating' }))).toBeNull();
  });
});

describe('[PLS-024] the properties on a shortlist', () => {
  it('reads every page of a long history', async () => {
    const ranges: number[][] = [];
    const events = await loadPulseShortlistEvents(async (from, to) => {
      ranges.push([from, to]);
      return Array.from(
        { length: from ? 1 : PULSE_SHORTLIST_EVENT_PAGE },
        (_, i) => saved(String(from + i), 'add')
      );
    });
    expect(events).toHaveLength(PULSE_SHORTLIST_EVENT_PAGE + 1);
    expect(ranges).toEqual([
      [0, 499],
      [500, 999],
    ]);
  });

  it('reads each property by its latest event and puts removed ones last', () => {
    const items = pulseShortlistItems([
      saved('1', 'remove'),
      saved('2', 'add'),
      saved('1', 'add'),
      saved('3', 'add'),
      saved('3', 'remove'),
      { ...saved('4', 'add'), property: null },
    ]);
    expect(items.map((item) => [item.propertyId, item.removed])).toEqual([
      ['2', false],
      ['3', false],
      ['1', true],
    ]);
    expect(items[0].image).toBe('cover.jpg');
    expect(pulseShortlistSummary(items)).toBe(
      '2 properties shortlisted · 1 removed'
    );
    expect(pulseShortlistSummary(items.slice(2))).toBe(
      'Nothing on their shortlist now · 1 removed'
    );
  });

  it('shows the code, the price or rent, and a status other than Available', () => {
    const detail = (over: Record<string, unknown>) =>
      pulseShortlistItemDetail(
        pulseShortlistItems([saved('1', 'add', over)])[0]
      );
    expect(detail({})).toBe('PROP-1 · ₹2 Cr');
    expect(detail({ price: 0, rent_per_month: 95000, status: 'Sold' })).toBe(
      'PROP-1 · ₹95,000/month · Sold'
    );
  });
});

describe('[PLS-024] archiving a grouped row', () => {
  it('reaches the visitor\u2019s older rows on pages that were never loaded', async () => {
    const [group] = groupPulseShortlists([row({ id: 'newest' })]);
    const pages = [
      Array.from({ length: PULSE_ENQUIRY_PAGE_SIZE }, (_, i) =>
        row({ id: `other${i}`, contact_id: 'c2' })
      ),
      [row({ id: 'older' })],
    ];
    const cursors: string[] = [];
    const rows = await pulseEnquiryGroupRows(group, async (cursor) => {
      cursors.push(cursor.beforeId);
      return pages.shift() ?? [];
    });
    expect(rows.map((r) => r.id)).toEqual(['newest', 'older']);
    expect(cursors).toEqual(['newest', `other${PULSE_ENQUIRY_PAGE_SIZE - 1}`]);
  });

  it('touches only the one row for any other kind', async () => {
    const [group] = groupPulseShortlists([row({ id: 'r', kind: 'rating' })]);
    await expect(
      pulseEnquiryGroupRows(group, () => Promise.reject(new Error('unused')))
    ).resolves.toEqual(group.rows);
  });

  it('waits for every write before reporting a failure', async () => {
    let finished = false;
    const slow = new Promise<void>((resolve) =>
      setTimeout(() => {
        finished = true;
        resolve();
      }, 5)
    );
    await expect(
      settlePulseArchive([Promise.reject(new Error('offline')), slow])
    ).rejects.toThrow('offline');
    expect(finished).toBe(true);
  });
});
