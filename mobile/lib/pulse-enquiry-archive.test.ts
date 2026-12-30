import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANALYTICS_REQUEST_TIMEOUT_MS } from './analytics-request';
import {
  archiveOldPulseEnquiries,
  fetchPulseEnquiries,
  setPulseEnquiryArchived,
} from './pulse-enquiries';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));

const NOW = new Date('2026-12-30T12:00:00Z');
const row = { kind: 'rating', id: 'r1' } as const;

beforeEach(() => {
  rpc.mockReset();
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => vi.useRealTimers());

describe('[PLS-023] archiving from the mobile Pulse screen', () => {
  it('reads the Active and Archived lists separately, page by page', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    await expect(fetchPulseEnquiries('a1')).resolves.toEqual([]);
    await fetchPulseEnquiries(
      'a1',
      { before: '2026-12-01T00:00:00Z', beforeId: 'r0' },
      'rating',
      true
    );
    expect(rpc.mock.calls).toEqual([
      [
        'pulse_enquiry_feed',
        expect.objectContaining({ p_kind: null, p_archived: false }),
      ],
      [
        'pulse_enquiry_feed',
        expect.objectContaining({
          p_account_id: 'a1',
          p_before: '2026-12-01T00:00:00Z',
          p_before_id: 'r0',
          p_kind: 'rating',
          p_archived: true,
        }),
      ],
    ]);
  });

  it.each([true, false])('sends one row with archived = %s', async (value) => {
    rpc.mockResolvedValue({ data: true, error: null });
    await setPulseEnquiryArchived('a1', row, value);
    expect(rpc.mock.calls).toEqual([
      [
        'set_pulse_enquiry_archived',
        { p_account_id: 'a1', p_kind: 'rating', p_id: 'r1', p_archived: value },
      ],
    ]);
  });

  it('archives the chosen kind past 30 days and returns the count', async () => {
    rpc.mockResolvedValue({ data: 3, error: null });
    await expect(archiveOldPulseEnquiries('a1', 'rating')).resolves.toBe(3);
    await archiveOldPulseEnquiries('a1');
    expect(rpc.mock.calls.map(([, args]) => args)).toEqual(
      ['rating', null].map((p_kind) => ({
        p_account_id: 'a1',
        p_before: '2026-11-30T12:00:00.000Z',
        p_kind,
      }))
    );
  });

  const calls = [
    ['a list', () => fetchPulseEnquiries('a1')],
    ['one row', () => setPulseEnquiryArchived('a1', row, true)],
    ['the bulk step', () => archiveOldPulseEnquiries('a1')],
  ] as const;

  it.each(calls)('reports a refusal of %s', async (_label, call) => {
    const error = { code: '42501', message: 'Not allowed' };
    rpc.mockResolvedValue({ data: null, error });
    await expect(call()).rejects.toBe(error);
  });

  it.each(calls)('gives up on %s that never answers', async (_label, call) => {
    rpc.mockReturnValue(new Promise(() => {}));
    const settled = vi.fn();
    call().catch(settled);
    await vi.advanceTimersByTimeAsync(ANALYTICS_REQUEST_TIMEOUT_MS);
    expect(settled).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'AnalyticsTimeoutError' })
    );
  });
});
