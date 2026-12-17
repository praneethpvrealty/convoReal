import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  title: null as string | null,
  filters: [] as [string, unknown][],
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const query = {
      select: () => query,
      eq: (col: string, val: unknown) => {
        state.filters.push([col, val]);
        return query;
      },
      maybeSingle: async () => ({
        data: state.title === null ? null : { title: state.title },
        error: null,
      }),
    };
    return { from: () => query };
  },
}));

import {
  expandTruncatedLabel,
  propertyIdFromReplyId,
  resolveInteractiveReplyLabel,
} from './list-reply-label';

const PROPERTY_ID = '0b9f3a2e-1c4d-4e5f-8a6b-7c8d9e0f1a2b';
const FULL = '3.5 BHK Apartment in Prestige Meridian Park – Phase 3';

describe('expandTruncatedLabel', () => {
  it('replaces a 24-character list row title with the full title', () => {
    expect(expandTruncatedLabel(FULL.substring(0, 24), FULL)).toBe(FULL);
  });

  it('expands a title cut with an ellipsis', () => {
    expect(expandTruncatedLabel('3.5 BHK Apartment in P…', FULL)).toBe(FULL);
  });

  it('keeps a label that is not a prefix of the title', () => {
    expect(expandTruncatedLabel('Yes, send details', FULL)).toBe(
      'Yes, send details'
    );
  });

  it('keeps the label when no title is known', () => {
    expect(expandTruncatedLabel('3.5 BHK', null)).toBe('3.5 BHK');
  });
});

describe('propertyIdFromReplyId', () => {
  it('reads the property id from a browse-list reply', () => {
    expect(propertyIdFromReplyId(`share_property_yes:${PROPERTY_ID}`)).toBe(
      PROPERTY_ID
    );
  });

  it('ignores other reply ids and malformed ids', () => {
    expect(propertyIdFromReplyId(`shortlist_property:${PROPERTY_ID}`)).toBe(
      null
    );
    expect(propertyIdFromReplyId('share_property_yes:abc')).toBe(null);
    expect(propertyIdFromReplyId(null)).toBe(null);
  });
});

describe('[INB-062] resolveInteractiveReplyLabel', () => {
  beforeEach(() => {
    state.title = FULL;
    state.filters = [];
  });

  it('stores the full property title, scoped to the account', async () => {
    const label = await resolveInteractiveReplyLabel(
      'acc-1',
      `share_property_yes:${PROPERTY_ID}`,
      '3.5 BHK Apartment in Pre'
    );
    expect(label).toBe(FULL);
    expect(state.filters).toContainEqual(['account_id', 'acc-1']);
    expect(state.filters).toContainEqual(['id', PROPERTY_ID]);
  });

  it('keeps the received text when the property is not found', async () => {
    state.title = null;
    expect(
      await resolveInteractiveReplyLabel(
        'acc-1',
        `share_property_yes:${PROPERTY_ID}`,
        '3.5 BHK Apartment in Pre'
      )
    ).toBe('3.5 BHK Apartment in Pre');
  });

  it('does not query for a reply that names no property', async () => {
    expect(await resolveInteractiveReplyLabel('acc-1', 'menu_x', 'Menu')).toBe(
      'Menu'
    );
    expect(state.filters).toEqual([]);
  });
});
