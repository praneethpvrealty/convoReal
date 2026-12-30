import { beforeEach, describe, expect, it, vi } from 'vitest';

const sync = vi.hoisted(() => vi.fn());
vi.mock('@/lib/inventory/listing-status-sync', () => ({
  setListingStatusFromDeal: sync,
}));

const remove = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({ storage: { from: () => ({ remove }) } }),
}));

import { foreignStoragePaths } from '@/test/foreign-storage-paths';

import { deletePipelineWithCleanup } from './delete-pipeline';

type Row = Record<string, unknown>;
type Failure = { code?: string; message: string };

let rows: Record<string, Row[]>;
let failures: Record<string, Failure>;
let steps: string[];
let filters: Record<string, unknown[][]>;

function fakeDb() {
  return {
    from(table: string) {
      let page: [number, number] | null = null;
      let status: string[] | null = null;
      const seen: unknown[][] = [];
      const keep =
        (op: string) =>
        (...args: unknown[]) => {
          seen.push([op, ...args]);
          if (op === 'in' && args[0] === 'status') status = args[1] as string[];
          return builder;
        };
      const builder: Record<string, unknown> = {
        select: () => builder,
        order: () => builder,
        limit: () => builder,
        eq: keep('eq'),
        neq: keep('neq'),
        in: keep('in'),
        range: (from: number, to: number) => {
          page = [from, to];
          return builder;
        },
        delete: () => {
          steps.push(`delete ${table}`);
          return builder;
        },
        then: (resolve: (value: unknown) => unknown) => {
          filters[table] = seen;
          if (table !== 'pipelines') steps.push(`read ${table}`);
          const all = (rows[table] ?? []).filter(
            (row) => !status || status.includes(row.status as string)
          );
          return Promise.resolve(
            failures[table]
              ? { data: null, error: failures[table] }
              : {
                  data: page ? all.slice(page[0], page[1] + 1) : all,
                  error: null,
                }
          ).then(resolve);
        },
      };
      return builder;
    },
  };
}

const run = async () => {
  const quiet = [
    vi.spyOn(console, 'error').mockImplementation(() => {}),
    vi.spyOn(console, 'warn').mockImplementation(() => {}),
  ];
  const result = await deletePipelineWithCleanup(
    { supabase: fakeDb() as never, accountId: 'acc-1' },
    'pl-1'
  );
  quiet.forEach((spy) => spy.mockRestore());
  return result;
};

const deal = (
  property_id: string | null,
  status: string,
  stage_type: string
) => ({
  property_id,
  status,
  stage: { name: 'Stage', stage_type },
});
const doc = (deal_id: string, storage_path: unknown) => ({
  deal_id,
  storage_path,
});

beforeEach(() => {
  rows = { pipelines: [{ id: 'pl-1' }] };
  failures = {};
  steps = [];
  filters = {};
  sync.mockReset().mockResolvedValue(true);
  remove.mockReset().mockResolvedValue({ error: null });
});

describe('[PIPE-009] deletePipelineWithCleanup', () => {
  it("removes the deals' stored files, and only their own", async () => {
    rows.deal_documents = [
      doc('d1', 'deal-documents/acc-1/d1/agreement.pdf'),
      doc('d2', 'deal-documents/acc-1/d2/id.pdf'),
      doc('d2', 'deal-documents/acc-2/d2/theirs.pdf'),
      doc('d2', 'deal-documents/acc-1/d9/other.pdf'),
      doc('d2', 'deal-documents/acc-1/d2/../../acc-2/x.pdf'),
      doc('d2', null),
    ];
    expect(await run()).toEqual({ ok: true, propertiesNotReopened: 0 });
    expect(remove.mock.calls).toEqual([
      [['acc-1/d1/agreement.pdf', 'acc-1/d2/id.pdf']],
    ]);
  });

  it("[ACC-044] removes only files in each deal's own folder", async () => {
    rows.deal_documents = [
      doc('d1', 'deal-documents/acc-1/d1/1-deed..pdf'),
      ...foreignStoragePaths('deal-documents', 'acc-1/d1').map(([, path]) =>
        doc('d1', path)
      ),
    ];
    await run();
    expect(remove.mock.calls).toEqual([[['acc-1/d1/1-deed..pdf']]]);
  });

  it('reads every file past the 1,000-row cap and removes them in batches', async () => {
    rows.deal_documents = Array.from({ length: 2050 }, (_, i) =>
      doc('d1', `deal-documents/acc-1/d1/${i}.pdf`)
    );
    await run();
    const removed = remove.mock.calls.flatMap(([paths]) => paths as string[]);
    expect(new Set(removed).size).toBe(2050);
    expect(
      Math.max(...remove.mock.calls.map(([paths]) => paths.length))
    ).toBeLessThanOrEqual(100);
  });

  it('reopens only the properties its deals held, once each, without messaging buyers', async () => {
    rows.deals = [
      deal('won', 'won', 'brokerage_paid'),
      deal('committed', 'open', 'committed'),
      deal('committed', 'open', 'committed'),
      deal('enquiry', 'open', 'open'),
      deal('lost', 'lost', 'committed'),
      deal(null, 'won', 'won'),
    ];
    rows.properties = [
      { id: 'won', status: 'Sold' },
      { id: 'committed', status: 'Under Contract' },
    ];
    expect(await run()).toEqual({ ok: true, propertiesNotReopened: 0 });
    expect(filters.properties).toContainEqual([
      'in',
      'id',
      ['won', 'committed'],
    ]);
    expect(sync.mock.calls.map((call) => call.slice(1))).toEqual([
      ['acc-1', 'won', 'Available', { notifyBuyers: false }],
      ['acc-1', 'committed', 'Available', { notifyBuyers: false }],
    ]);
  });

  it('leaves a held property alone once its status was changed by hand', async () => {
    rows.deals = [deal('p1', 'won', 'won')];
    rows.properties = [{ id: 'p1', status: 'Off Market' }];
    await run();
    expect(sync).not.toHaveBeenCalled();
  });

  it('counts the properties it could not reopen', async () => {
    rows.deals = [deal('p1', 'won', 'won'), deal('p2', 'won', 'won')];
    rows.properties = [
      { id: 'p1', status: 'Sold' },
      { id: 'p2', status: 'Sold' },
    ];
    sync.mockResolvedValueOnce(false);
    expect(await run()).toEqual({ ok: true, propertiesNotReopened: 1 });

    failures.properties = { message: 'timeout' };
    expect(await run()).toEqual({ ok: true, propertiesNotReopened: 2 });
  });

  it.each(['deals', 'deal_documents'])(
    'deletes nothing when the %s cannot be read',
    async (table) => {
      failures[table] = { message: 'timeout' };
      expect(await run()).toMatchObject({ ok: false, status: 500 });
      expect(steps).not.toContain('delete pipelines');
    }
  );

  it('stays inside the account and touches nothing when no pipeline matched', async () => {
    rows = {
      pipelines: [],
      deals: [deal('p1', 'won', 'won')],
      deal_documents: [doc('d1', 'deal-documents/acc-1/d1/a.pdf')],
    };
    expect(await run()).toMatchObject({ ok: false, status: 404 });
    for (const table of ['pipelines', 'deals', 'deal_documents']) {
      expect(filters[table]).toContainEqual(['eq', 'account_id', 'acc-1']);
    }
    expect(remove).not.toHaveBeenCalled();
    expect(sync).not.toHaveBeenCalled();
  });

  it.each([
    ['23001', 'Move the 2 journey item(s) out first', 409, /^Move the 2/],
    ['57014', 'canceling statement', 500, /^Failed to delete pipeline$/],
    ['23514', 'another rule', 500, /^Failed to delete pipeline$/],
  ])(
    'keeps every file and property when the delete is refused with %s',
    async (code, message, status, error) => {
      rows.deals = [deal('p1', 'won', 'won')];
      rows.deal_documents = [doc('d1', 'deal-documents/acc-1/d1/a.pdf')];
      failures.pipelines = { code, message };
      expect(await run()).toEqual({
        ok: false,
        status,
        error: expect.stringMatching(error),
      });
      expect(remove).not.toHaveBeenCalled();
      expect(sync).not.toHaveBeenCalled();
    }
  );

  it('[INV-010] names the invoice when one is why', async () => {
    failures.pipelines = { code: '23514', message: 'Invoice INV-7 is issued' };
    rows.invoices = [{ id: 'i1' }];
    expect(await run()).toEqual({
      ok: false,
      status: 409,
      code: 'DEAL_HAS_INVOICE',
      error: expect.stringMatching(
        /^A deal in this pipeline has an invoice on record/
      ),
    });
    expect(filters.invoices).toContainEqual(['neq', 'status', 'draft']);
  });
});
