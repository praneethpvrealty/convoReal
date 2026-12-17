import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/contacts/preference-sync', () => ({
  syncContactPreferences: vi.fn(async () => ({ status: 'updated' })),
}));

import { syncContactPreferences } from '@/lib/contacts/preference-sync';
import { captureStatedRequirement } from './requirement-capture';

let existing: string | null = null;
const updates: { row: unknown; filters: [string, unknown][] }[] = [];

function db() {
  return {
    from: vi.fn(() => {
      const filters: [string, unknown][] = [];
      let pending: unknown = null;
      const chain: Record<string, unknown> = {
        select: vi.fn(() => chain),
        update: vi.fn((row: unknown) => {
          pending = row;
          return chain;
        }),
        eq: vi.fn((col: string, val: unknown) => {
          filters.push([col, val]);
          return chain;
        }),
        maybeSingle: vi.fn(async () => ({
          data: { requirements: existing },
          error: null,
        })),
        then: (resolve: (v: { error: null }) => void) => {
          if (pending) updates.push({ row: pending, filters });
          resolve({ error: null });
        },
      };
      return chain;
    }),
  } as never;
}

describe('[INB-063] captureStatedRequirement', () => {
  beforeEach(() => {
    existing = null;
    updates.length = 0;
    vi.mocked(syncContactPreferences).mockClear();
  });

  it('appends the requirement, scoped to the account, and re-extracts', async () => {
    existing = 'Commercial in Koramangala';
    const stated = 'Looking for commercial property with rental income only';
    await expect(
      captureStatedRequirement(db(), 'acc-1', 'c-1', stated)
    ).resolves.toBe(stated);
    expect(updates).toHaveLength(1);
    expect(updates[0].row).toEqual({
      requirements: `Commercial in Koramangala\n${stated}`,
    });
    expect(updates[0].filters).toEqual([
      ['id', 'c-1'],
      ['account_id', 'acc-1'],
    ]);
    expect(syncContactPreferences).toHaveBeenCalledWith(
      expect.anything(),
      'acc-1',
      'c-1'
    );
  });

  it('writes nothing for a line already in the brief or with no requirement in it', async () => {
    existing = 'Looking for commercial property with rental income only';
    await captureStatedRequirement(db(), 'acc-1', 'c-1', existing);
    await captureStatedRequirement(db(), 'acc-1', 'c-1', 'Oh ok. .');
    expect(updates).toHaveLength(0);
    expect(syncContactPreferences).not.toHaveBeenCalled();
  });
});
