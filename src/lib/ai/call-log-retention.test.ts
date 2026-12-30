import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { deleteOldAiCallLogs } from './call-log-retention';

function fakeDb(result: { count: number | null; error: unknown }) {
  const lt = vi.fn(async () => result);
  const remove = vi.fn(() => ({ lt }));
  const from = vi.fn(() => ({ delete: remove }));
  return { db: { from } as unknown as SupabaseClient, from, lt };
}

describe('[ACC-045] AI request log retention', () => {
  it('deletes only entries more than 30 days old', async () => {
    const { db, from, lt } = fakeDb({ count: 4, error: null });
    expect(
      await deleteOldAiCallLogs(db, new Date('2026-12-31T03:00:00Z'))
    ).toBe(4);
    expect(from).toHaveBeenCalledWith('ai_call_log');
    expect(lt).toHaveBeenCalledWith('created_at', '2026-12-01T03:00:00.000Z');
  });

  it('fails loudly when the delete fails', async () => {
    const { db } = fakeDb({ count: null, error: { message: 'down' } });
    await expect(deleteOldAiCallLogs(db)).rejects.toThrow('down');
  });
});
