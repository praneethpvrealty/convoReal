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

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: toastMock }));

const db = vi.hoisted(() => ({
  counted: 0,
  deals: { count: 0 } as { count: number | null; error?: { message: string } },
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({
        eq: async () => {
          db.counted += 1;
          return { error: null, ...db.deals };
        },
      }),
    }),
  }),
}));

import { PipelineSettings } from './pipeline-settings';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  db.counted = 0;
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

async function deletePipeline(
  response: Response | Error,
  shown: keyof typeof toastMock
) {
  const request = vi.fn(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  vi.stubGlobal('fetch', request);
  askToDelete();
  fireEvent.click(screen.getByRole('button', { name: 'Delete Pipeline' }));
  await waitFor(() => expect(toastMock[shown]).toHaveBeenCalledTimes(1));
  expect(request).toHaveBeenCalledWith('/api/pipelines/pl1', {
    method: 'DELETE',
  });
  return toastMock[shown].mock.calls[0][0] as string;
}

describe('[INV-010] a pipeline that could not be deleted', () => {
  it('shows the reason the server gives', async () => {
    const error = 'A deal in this pipeline has an invoice on record';
    expect(
      await deletePipeline(Response.json({ error }, { status: 409 }), 'error')
    ).toBe(error);
  });

  it.each([
    ['gives none', new Response('', { status: 502 })],
    ['cannot be reached', new Error('offline')],
  ])('still says it failed when the server %s', async (_why, response) => {
    expect(await deletePipeline(response, 'error')).toBe(
      'Failed to delete pipeline'
    );
  });
});

describe('[PIPE-009] a deleted pipeline', () => {
  const deleted = (properties_not_reopened: number) =>
    Response.json({ data: { deleted: true, properties_not_reopened } });

  it('is confirmed plainly when everything was cleaned up', async () => {
    expect(await deletePipeline(deleted(0), 'success')).toBe(
      'Pipeline deleted'
    );
    expect(toastMock.warning).not.toHaveBeenCalled();
  });

  it.each([
    [1, /1 property could not be set back to Available/],
    [3, /3 properties could not be set back to Available/],
  ])('says when %i kept its old status', async (count, expected) => {
    expect(await deletePipeline(deleted(count), 'warning')).toMatch(expected);
    expect(toastMock.success).not.toHaveBeenCalled();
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
    expect(!!screen.queryByText(/back to Available unless/)).toBe(count > 0);
  });

  it('still says the deals are deleted when they could not be counted', async () => {
    db.deals = { count: null, error: { message: 'network' } };
    askToDelete();
    await waitFor(() => expect(db.counted).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(
      screen.getByText(
        /^All deals in this pipeline will be permanently deleted/
      )
    ).toBeTruthy();
  });
});
