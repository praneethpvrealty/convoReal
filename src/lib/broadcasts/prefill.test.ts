import { describe, expect, it, vi } from 'vitest';
import {
  BROADCAST_PREFILL_MAX_CONTACTS,
  clearBroadcastPrefill,
  offerBroadcastPrefill,
  pendingBroadcastPrefill,
  readBroadcastPrefill,
  watchBroadcastPrefill,
} from './prefill';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('broadcast prefill', () => {
  it('[CPL-029] keeps only a real message and real contact ids', () => {
    expect(
      readBroadcastPrefill({
        name: '  Check in on  Duo City ',
        message: ' Still\nconsidering it? ',
        contactIds: [id(1), id(1), 'not-an-id', 7, id(2)],
      })
    ).toEqual({
      name: 'Check in on Duo City',
      message: 'Still considering it?',
      contactIds: [id(1), id(2)],
    });
    expect(readBroadcastPrefill({ message: 'Hi', contactIds: [] })).toBeNull();
    expect(
      readBroadcastPrefill({ message: ' ', contactIds: [id(1)] })
    ).toBeNull();
    expect(readBroadcastPrefill('nope')).toBeNull();
    expect(
      readBroadcastPrefill({
        message: 'Hi',
        contactIds: Array.from({ length: 900 }, (_, index) => id(index)),
      })?.contactIds
    ).toHaveLength(BROADCAST_PREFILL_MAX_CONTACTS);
  });

  it('[CPL-029] hands one offer to the composer and forgets it once taken', () => {
    const seen = vi.fn();
    const stop = watchBroadcastPrefill(seen);
    expect(offerBroadcastPrefill({ message: '', contactIds: [id(1)] })).toBe(
      false
    );
    expect(pendingBroadcastPrefill()).toBeNull();
    expect(offerBroadcastPrefill({ message: 'Hi', contactIds: [id(1)] })).toBe(
      true
    );
    const offered = pendingBroadcastPrefill();
    expect(offered?.message).toBe('Hi');
    expect(seen).toHaveBeenCalledTimes(1);

    clearBroadcastPrefill({ name: '', message: 'other', contactIds: [] });
    expect(pendingBroadcastPrefill()).toBe(offered);
    clearBroadcastPrefill(offered!);
    expect(pendingBroadcastPrefill()).toBeNull();
    expect(seen).toHaveBeenCalledTimes(2);

    stop();
    offerBroadcastPrefill({ message: 'Again', contactIds: [id(2)] });
    expect(seen).toHaveBeenCalledTimes(2);
    clearBroadcastPrefill(pendingBroadcastPrefill()!);
  });
});
