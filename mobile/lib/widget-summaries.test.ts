import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  profile: { account_id: 'acc-1' } as { account_id: string } | null,
  counts: {} as Record<string, { count: number | null; error: Error | null }>,
  filters: [] as [string, string, unknown][],
  feedLimit: 0,
}));

vi.mock('./auth-store', () => ({ ensureProfile: async () => state.profile }));

vi.mock('./pulse', () => ({
  fetchPulseFeed: async (_cursor: null, limit: number) => {
    state.feedLimit = limit;
    return [];
  },
}));

vi.mock('./supabase', () => ({
  supabase: {
    from: () => {
      let eventType = '';
      const query = {
        select: () => query,
        eq: (column: string, value: string) => {
          state.filters.push(['eq', column, value]);
          if (column === 'event_type') eventType = value;
          return query;
        },
        gte: (column: string, value: string) => {
          state.filters.push(['gte', column, value]);
          return Promise.resolve(state.counts[eventType]);
        },
      };
      return query;
    },
  },
}));

import { PULSE_WIDGET_FEED_SIZE } from './pulse-feed';
import { fetchWidgetSummary } from './widget-summaries';

describe('[PLS-018] Pulse widget summary', () => {
  beforeEach(() => {
    state.profile = { account_id: 'acc-1' };
    state.counts = {
      open: { count: 5, error: null },
      view_property: { count: 12, error: null },
    };
    state.filters = [];
    state.feedLimit = 0;
  });

  it("counts today's opens and property views in the caller's account", async () => {
    const summary = await fetchWidgetSummary('pulse');
    expect(summary).toEqual({
      value: '5',
      sub: 'opens today · 12 views',
      lines: [],
    });
    expect(state.filters).toContainEqual(['eq', 'account_id', 'acc-1']);
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    expect(state.filters).toContainEqual([
      'gte',
      'created_at',
      midnight.toISOString(),
    ]);
    expect(state.feedLimit).toBe(PULSE_WIDGET_FEED_SIZE);
  });

  it('fails rather than showing a zero it did not count', async () => {
    state.counts.open = { count: null, error: new Error('offline') };
    await expect(fetchWidgetSummary('pulse')).rejects.toThrow('offline');
    state.profile = null;
    await expect(fetchWidgetSummary('pulse')).rejects.toThrow(
      'No workspace profile'
    );
  });
});
