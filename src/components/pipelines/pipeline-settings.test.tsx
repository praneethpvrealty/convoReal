// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { Pipeline, PipelineStage } from '@/types';

const NO_STAGES: PipelineStage[] = [];

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastMock }));

const db = vi.hoisted(() => ({
  refusal: null as { code: string; message: string } | null,
  invoices: [] as { id: string }[],
  asked: [] as string[],
  deals: { count: 0 } as { count: number | null; error?: { message: string } },
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: (table: string) => {
      db.asked.push(table);
      const result =
        table === 'invoices'
          ? { data: db.invoices, error: null }
          : table === 'deals'
            ? { error: null, ...db.deals }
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
  db.deals = { count: 0 };
});

const PIPELINE = { id: 'pl1', name: 'Sales' } as Pipeline;

function askToDelete() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <PipelineSettings
        open
        onOpenChange={vi.fn()}
        pipeline={PIPELINE}
        stages={NO_STAGES}
        onPipelinesChanged={vi.fn()}
        onStagesChanged={vi.fn()}
        onCreateNewPipeline={vi.fn()}
      />
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: 'Delete Pipeline' }));
}

async function deletePipeline(code: string) {
  db.refusal = { code, message: 'refused by the database' };
  askToDelete();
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

describe('[PIPE-008] the warning before a pipeline is deleted', () => {
  it.each([
    [12, /^All 12 deals in this pipeline will be permanently deleted, /],
    [1, /^The 1 deal in this pipeline will be permanently deleted, /],
    [0, /^This pipeline has no deals\. Deleting it can't be undone\.$/],
  ])('says what goes when it holds %i', async (count, expected) => {
    db.deals = { count };
    askToDelete();
    expect(await screen.findByText(expected)).toBeTruthy();
    expect(screen.queryByText(/archive/i)).toBeNull();
  });

  it('still says the deals are deleted when they could not be counted', async () => {
    db.deals = { count: null, error: { message: 'network' } };
    askToDelete();
    await waitFor(() => expect(db.asked).toContain('deals'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(
      screen.getByText(
        /^All deals in this pipeline will be permanently deleted/
      )
    ).toBeTruthy();
  });
});
