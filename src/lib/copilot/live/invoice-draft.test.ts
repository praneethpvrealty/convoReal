import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/deals/new-deal-focus', () => ({ focusNewDealJourney: vi.fn() }));
vi.mock('@/lib/deals/participants-server', () => ({
  syncDealParticipants: vi.fn(),
}));
vi.mock('@/lib/deals/server', async (original) => ({
  ...(await original<object>()),
  actorName: async () => 'Agent',
}));
vi.mock('@/lib/deals/default-pipeline', () => ({
  resolveDefaultPipeline: async () => ({ id: 'pipe' }),
}));
vi.mock('@/lib/invoices/create-draft', async (original) => ({
  ...(await original<object>()),
  prepareInvoice: vi.fn(),
  insertInvoiceDraft: vi.fn(),
}));

vi.mock('@/lib/inventory/listing-status-sync', () => ({
  setListingStatusFromDeal: vi.fn(async () => true),
}));

import { setListingStatusFromDeal } from '@/lib/inventory/listing-status-sync';
import {
  insertInvoiceDraft,
  prepareInvoice,
} from '@/lib/invoices/create-draft';
import { buildPrefill } from '@/lib/invoices/prefill';
import type { InvoiceSettings } from '@/lib/invoices/types';
import {
  LIVE_INVOICE_GSTIN,
  LIVE_INVOICE_RATE,
  LIVE_INVOICE_VALUE,
} from './invoice';
import { createLiveInvoice, planLiveInvoice } from './invoice-draft';
import type { LiveInvoice } from './protocol';

const CONTACT = '11111111-1111-4111-8111-111111111111';
const LISTING = '22222222-2222-4222-8222-222222222222';
const REQUEST = new Request('http://localhost');
const NOW = new Date('2026-12-29T20:00:00Z');

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let writes: Array<{ table: string; kind: string; row: Row }>;
let filters: Array<[string, string, unknown]>;

function from(table: string) {
  let rows = tables[table] ?? [];
  const b: Record<string, unknown> = {};
  const keep = (test: (row: Row) => boolean) => {
    rows = rows.filter(test);
    return b;
  };
  b.select = () => b;
  b.order = () => b;
  b.limit = () => b;
  b.eq = (key: string, value: unknown) => {
    filters.push([table, key, value]);
    return key === 'account_id' ? b : keep((row) => row[key] === value);
  };
  b.neq = (key: string, value: unknown) => keep((row) => row[key] !== value);
  b.is = (key: string, value: unknown) =>
    keep((row) => (row[key] ?? null) === value);
  b.insert = (row: Row) => {
    writes.push({ table, kind: 'insert', row });
    rows = [{ ...row, id: 'new-deal' }];
    return b;
  };
  b.update = (row: Row) => {
    writes.push({ table, kind: 'update', row });
    return b;
  };
  b.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
  b.single = b.maybeSingle;
  b.then = (done: (value: unknown) => unknown) =>
    Promise.resolve({ data: rows, error: null }).then(done);
  return b;
}

const ctx = {
  supabase: { from },
  accountId: 'acct',
  userId: 'user',
  profileId: 'profile',
} as never;

const SETTINGS = {
  legal_name: 'Sample Realty',
  default_sac: '997212',
  default_particulars: 'Real Estate Brokerage Services',
  default_share_percent: 50,
  gst_mode: 'intra',
  gst_rate: 18,
  state_code: '29',
  state_name: 'Karnataka',
  address_lines: [],
} as unknown as InvoiceSettings;

const ASKED: LiveInvoice = {
  contactId: CONTACT,
  property: 'Site No. 7, Lake Road',
  value: 80000000,
  percent: 1,
  side: 'buyer',
};

const deal = (over: Row = {}): Row => ({
  id: 'd1',
  title: 'Ravi — Site No. 7, Lake Road',
  value: 0,
  currency: 'INR',
  brokerage_type: null,
  brokerage_value: null,
  contact_id: CONTACT,
  property_id: null,
  status: 'open',
  ...over,
});

beforeEach(() => {
  writes = [];
  filters = [];
  tables = {
    contacts: [{ id: CONTACT, name: 'Ravi', phone: '1' }],
    properties: [
      {
        id: LISTING,
        title: 'Corner site',
        unit_no: '7',
        price: 90000000,
        status: 'Available',
      },
    ],
    deals: [],
    invoices: [],
    pipelines: [{ id: 'pipe' }],
    pipeline_stages: [
      {
        id: 's1',
        name: 'New',
        position: 0,
        stage_type: 'open',
        pipeline_id: 'pipe',
      },
    ],
  };
  vi.mocked(prepareInvoice).mockImplementation(async (_ctx, about, terms) => ({
    prefill: buildPrefill({
      deal: { ...about, id: about.id ?? '' } as never,
      property: null,
      contact: { salutation: null, name: 'Ravi' },
      settings: SETTINGS,
      ...terms,
    }),
    settings: SETTINGS,
    partyId: null,
  }));
  vi.mocked(setListingStatusFromDeal).mockClear();
  vi.mocked(insertInvoiceDraft).mockReset();
  vi.mocked(insertInvoiceDraft).mockResolvedValue({
    invoice: { id: 'inv1' },
  } as never);
});

describe('an invoice asked for in Helper Live', () => {
  it('[CPL-052] works out the draft without writing anything', async () => {
    const plan = await planLiveInvoice(ctx, ASKED, NOW);
    if ('error' in plan) throw new Error(plan.error);
    expect(plan).toMatchObject({
      brokerage: 800000,
      sharePercent: 100,
      total: 944000,
      deal: null,
      listing: null,
    });
    expect(writes).toEqual([]);
    expect(insertInvoiceDraft).not.toHaveBeenCalled();
    expect(vi.mocked(prepareInvoice).mock.calls[0][2].invoiceDate).toBe(
      '2026-12-30'
    );
    for (const table of ['contacts', 'deals'])
      expect(filters).toContainEqual([table, 'account_id', 'acct']);
  });

  it('[CPL-052] opens a deal and the draft only when created', async () => {
    const made = await createLiveInvoice(ctx, ASKED, 'web', REQUEST, NOW);
    expect(made).toEqual({
      navigateTo: '/deals/new-deal?tab=invoices&invoice=inv1',
      existing: false,
    });
    expect(writes.map(({ table, kind }) => `${kind} ${table}`)).toEqual([
      'insert deals',
      'insert deal_milestones',
    ]);
    expect(setListingStatusFromDeal).not.toHaveBeenCalled();
    expect(writes[0].row).toMatchObject({
      account_id: 'acct',
      contact_id: CONTACT,
      value: 80000000,
      brokerage_value: 1,
      status: 'open',
    });
  });

  it('[CPL-052] uses the deal already open, filling only empty figures', async () => {
    tables.deals = [deal()];
    await createLiveInvoice(ctx, ASKED, 'web', REQUEST, NOW);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      kind: 'update',
      row: { value: 80000000, brokerage_value: 1 },
    });

    writes = [];
    tables.deals = [
      deal({
        value: 70000000,
        brokerage_type: 'percentage',
        brokerage_value: 2,
      }),
    ];
    const plan = await planLiveInvoice(ctx, ASKED, NOW);
    expect('error' in plan ? [] : plan.notes.join(' ')).toContain(
      'They stay as they are'
    );
    await createLiveInvoice(ctx, ASKED, 'web', REQUEST, NOW);
    expect(writes).toEqual([]);
  });

  it('[CPL-052] opens the same draft again instead of making a second', async () => {
    tables.deals = [deal()];
    tables.invoices = [
      {
        id: 'inv0',
        status: 'draft',
        deal_id: 'd1',
        contact_id: CONTACT,
        side: 'buyer',
        taxable_total: 800000,
      },
    ];
    expect(await createLiveInvoice(ctx, ASKED, 'web', REQUEST, NOW)).toEqual({
      navigateTo: '/deals/d1?tab=invoices&invoice=inv0',
      existing: true,
    });
    expect(insertInvoiceDraft).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it('[CPL-052] charges the GST asked for when the settings charge none', async () => {
    const unregistered = {
      ...SETTINGS,
      gst_mode: 'nil',
      gst_rate: 0,
    } as InvoiceSettings;
    vi.mocked(prepareInvoice).mockImplementation(
      async (_ctx, about, terms) => ({
        prefill: buildPrefill({
          deal: { ...about, id: about.id ?? '' } as never,
          property: null,
          contact: { salutation: null, name: 'Ravi' },
          settings: unregistered,
          ...terms,
        }),
        settings: unregistered,
        partyId: null,
      })
    );
    const none = await planLiveInvoice(ctx, ASKED, NOW);
    if ('error' in none) throw new Error(none.error);
    expect(none).toMatchObject({ cgst: 0, sgst: 0, igst: 0, total: 800000 });
    expect(none.notes).not.toContain(LIVE_INVOICE_GSTIN);

    const plan = await planLiveInvoice(ctx, { ...ASKED, gst: 18 }, NOW);
    if ('error' in plan) throw new Error(plan.error);
    expect(plan).toMatchObject({
      cgst: 72000,
      sgst: 72000,
      igst: 0,
      gstRate: 18,
      total: 944000,
    });
    expect(plan.invoice.gst).toBe(18);
    expect(plan.notes).toContain(LIVE_INVOICE_GSTIN);

    await createLiveInvoice(ctx, { ...ASKED, gst: 18 }, 'web', REQUEST, NOW);
    expect(
      vi.mocked(insertInvoiceDraft).mock.calls[0][2].prefill
    ).toMatchObject({ gst_mode: 'intra', gst_rate: 18, grand_total: 944000 });
  });

  it('[CPL-052] leaves GST off one invoice when asked to', async () => {
    const plan = await planLiveInvoice(ctx, { ...ASKED, gst: 0 }, NOW);
    if ('error' in plan) throw new Error(plan.error);
    expect(plan).toMatchObject({ cgst: 0, sgst: 0, igst: 0, total: 800000 });
    expect(plan.invoice.gst).toBe(0);
  });

  it('[CPL-052] puts GST asked for afterwards on the draft already made', async () => {
    tables.deals = [deal()];
    const made = {
      id: 'inv0',
      status: 'draft',
      deal_id: 'd1',
      contact_id: CONTACT,
      side: 'buyer',
      taxable_total: 800000,
      gst_mode: 'nil',
      gst_rate: 0,
      line_items: [{ sl_no: 1, taxable_value: 800000 }],
      issuer: { state_code: '29' },
      place_of_supply_code: '29',
    };
    tables.invoices = [made];
    expect(
      await createLiveInvoice(ctx, { ...ASKED, gst: 18 }, 'web', REQUEST, NOW)
    ).toEqual({
      navigateTo: '/deals/d1?tab=invoices&invoice=inv0',
      existing: true,
    });
    expect(insertInvoiceDraft).not.toHaveBeenCalled();
    expect(writes).toEqual([
      {
        table: 'invoices',
        kind: 'update',
        row: expect.objectContaining({
          gst_mode: 'intra',
          gst_rate: 18,
          taxable_total: 800000,
          cgst: 72000,
          sgst: 72000,
          igst: 0,
          grand_total: 944000,
        }),
      },
    ]);
    expect(filters).toContainEqual(['invoices', 'status', 'draft']);

    writes = [];
    tables.invoices = [{ ...made, gst_mode: 'intra', gst_rate: 18 }];
    await createLiveInvoice(ctx, { ...ASKED, gst: 18 }, 'web', REQUEST, NOW);
    expect(writes).toEqual([]);

    tables.invoices = [
      {
        ...made,
        gst_mode: 'inter',
        gst_rate: 18,
        issuer: {},
        place_of_supply_code: null,
      },
    ];
    await createLiveInvoice(ctx, { ...ASKED, gst: 12 }, 'web', REQUEST, NOW);
    expect(writes[0].row).toMatchObject({
      gst_mode: 'inter',
      gst_rate: 12,
      cgst: 0,
      sgst: 0,
      igst: 96000,
      grand_total: 896000,
    });

    writes = [];
    tables.invoices = [{ ...made, status: 'issued' }];
    expect(
      await createLiveInvoice(ctx, { ...ASKED, gst: 18 }, 'web', REQUEST, NOW)
    ).toEqual({ navigateTo: '/deals/d1?tab=invoices', existing: true });
    expect(writes).toEqual([]);
  });

  it('[CPL-052] asks for what is missing', async () => {
    expect(
      await planLiveInvoice(ctx, { contactId: CONTACT, value: 100 }, NOW)
    ).toMatchObject({ error: LIVE_INVOICE_RATE });
    expect(
      await planLiveInvoice(ctx, { contactId: CONTACT, percent: 1 }, NOW)
    ).toMatchObject({ error: LIVE_INVOICE_VALUE });
    expect(
      await planLiveInvoice(ctx, { ...ASKED, discount: 9e8 }, NOW)
    ).toMatchObject({ status: 400 });
    tables.contacts = [];
    expect(await planLiveInvoice(ctx, ASKED, NOW)).toMatchObject({
      status: 404,
    });
  });

  it('[CPL-052] says when it used the asking price', async () => {
    const plan = await planLiveInvoice(
      ctx,
      { contactId: CONTACT, propertyId: LISTING, percent: 1 },
      NOW
    );
    if ('error' in plan) throw new Error(plan.error);
    expect(plan.brokerage).toBe(900000);
    expect(plan.notes.join(' ')).toContain('asking price');
  });

  it('[CPL-052] marks the listing under contract, and says so first', async () => {
    tables.pipeline_stages[0].stage_type = 'committed';
    const asked = { ...ASKED, propertyId: LISTING };
    const plan = await planLiveInvoice(ctx, asked, NOW);
    expect('error' in plan ? '' : plan.notes.join(' ')).toContain(
      'marks this listing Under Contract'
    );
    expect(setListingStatusFromDeal).not.toHaveBeenCalled();
    await createLiveInvoice(ctx, asked, 'web', REQUEST, NOW);
    expect(setListingStatusFromDeal).toHaveBeenCalledWith(
      expect.anything(),
      'acct',
      LISTING,
      'Under Contract'
    );
  });

  it('[CPL-052] leaves a listing already marked sold alone', async () => {
    tables.pipeline_stages[0].stage_type = 'committed';
    tables.properties[0].status = 'Sold';
    await createLiveInvoice(
      ctx,
      { ...ASKED, propertyId: LISTING },
      'web',
      REQUEST,
      NOW
    );
    expect(setListingStatusFromDeal).not.toHaveBeenCalled();
  });

  it('[CPL-052] never links a listing that stands in for another number', async () => {
    tables.properties[0].unit_no = '8';
    const asked = { ...ASKED, propertyId: LISTING };
    const plan = await planLiveInvoice(ctx, asked, NOW);
    if ('error' in plan) throw new Error(plan.error);
    expect(plan.listing).toBeNull();
    expect(plan.invoice.propertyId).toBeUndefined();
    expect(plan.notes.join(' ')).toContain('is a different property');
    await createLiveInvoice(ctx, asked, 'web', REQUEST, NOW);
    expect(writes[0].row.property_id).toBeNull();
  });

  it('[CPL-052] carries the share so a second press bills the same', async () => {
    tables.deals = [
      deal({
        value: 100000000,
        brokerage_type: 'percentage',
        brokerage_value: 1,
      }),
    ];
    const plan = await planLiveInvoice(
      ctx,
      { contactId: CONTACT, dealId: 'd1' },
      NOW
    );
    if ('error' in plan) throw new Error(plan.error);
    expect(plan.invoice.share).toBe(50);
    await createLiveInvoice(ctx, plan.invoice, 'web', REQUEST, NOW);
    expect(vi.mocked(prepareInvoice).mock.lastCall?.[2].sharePercent).toBe(50);
  });
});
