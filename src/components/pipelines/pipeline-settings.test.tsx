// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

import type { Pipeline } from '@/types';

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastMock }));

const db = vi.hoisted(() => ({
  refusal: null as { code: string; message: string } | null,
  invoices: [] as { id: string }[],
  asked: [] as string[],
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: (table: string) => {
      db.asked.push(table);
      const result =
        table === 'invoices'
          ? { data: db.invoices, error: null }
          : { data: null, error: db.refusal };
      const chain: Record<string, unknown> = {
        delete: () => chain,
        select: () => chain,
        eq: () => chain,
        neq: () => chain,
        limit: () => chain,
        then: (resolve: (value: typeof result) => unknown) =>
          Promise.resolve(result).then(resolve),
      };
      return chain;
    },
  }),
}));

import { PipelineSettings } from './pipeline-settings';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  db.invoices = [];
  db.asked = [];
});

async function deletePipeline(code: string) {
  db.refusal = { code, message: 'refused by the database' };
  render(
    <PipelineSettings
      open
      onOpenChange={vi.fn()}
      pipeline={{ id: 'pl1', name: 'Sales' } as Pipeline}
      stages={[]}
      onPipelinesChanged={vi.fn()}
      onStagesChanged={vi.fn()}
      onCreateNewPipeline={vi.fn()}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Delete Pipeline' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete Pipeline' }));
  await waitFor(() => expect(toastMock.error).toHaveBeenCalledTimes(1));
  return toastMock.error.mock.calls[0][0] as string;
}

describe('[INV-010] deleting a pipeline', () => {
  it('says a deal in it has an invoice on record', async () => {
    db.invoices = [{ id: 'i1' }];
    expect(await deletePipeline('23514')).toMatch(
      /^A deal in this pipeline has an invoice on record/
    );
  });

  it('does not blame an invoice when there is none', async () => {
    expect(await deletePipeline('23514')).toBe('Failed to delete pipeline');
  });

  it('keeps the other reasons it already gave', async () => {
    db.invoices = [{ id: 'i1' }];
    expect(await deletePipeline('23001')).toBe('refused by the database');
    expect(db.asked).not.toContain('invoices');
  });
});
