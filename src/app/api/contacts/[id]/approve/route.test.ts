import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  contact: {
    id: 'c1',
    name: 'Ali Yousuff',
    status: 'pending_review',
    last_inquired_property_id: 'prop-20',
  } as Record<string, unknown> | null,
  property: {
    id: 'prop-20',
    title: '2400 Sqft Commercial Plot on 100 feet JP Nagar 4th Phase',
    status: 'Under Contract',
    location: 'JP Nagar 4th Phase, Bangalore',
    price: 84000000,
  } as Record<string, unknown> | null,
  contactUpdates: [] as Record<string, unknown>[],
  conversationUpdates: [] as Record<string, unknown>[],
  unavailable: null as Record<string, unknown> | null,
  details: [] as Record<string, unknown>[],
  inquiries: [] as Record<string, unknown>[],
  updatedRows: [{ id: 'c1' }] as { id: string }[],
  contactReads: [] as (Record<string, unknown> | null)[],
}));

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: 'acc-1',
    userId: 'user-1',
    role: 'agent',
    supabase: { from: table },
  }),
  toErrorResponse: (err: unknown) =>
    Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    ),
}));

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
  RATE_LIMITS: { adminAction: {} },
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({ from: table }),
}));

vi.mock('@/lib/contacts/approve-unavailable-listing', () => ({
  tellApprovedLeadListingUnavailable: async () => state.unavailable,
}));

vi.mock('@/lib/whatsapp/share-property-send', () => ({
  sendPropertyToContact: async (args: Record<string, unknown>) => {
    state.details.push(args);
    return { sent: true, channel: 'freeform', conversationId: 'conv-1' };
  },
}));

function table(name: string) {
  const builder = {
    select: () => builder,
    eq: () => builder,
    update: (patch: Record<string, unknown>) => {
      if (name === 'contacts') state.contactUpdates.push(patch);
      if (name === 'conversations') state.conversationUpdates.push(patch);
      return builder;
    },
    upsert: async (row: Record<string, unknown>) => {
      if (name === 'contact_property_inquiries') state.inquiries.push(row);
      return { error: null };
    },
    maybeSingle: async () => ({
      data:
        name === 'contacts'
          ? (state.contactReads.shift() ?? state.contact)
          : name === 'properties'
            ? state.property
            : name === 'showcase_settings'
              ? { subdomain: 'aryavarta', currency: 'INR' }
              : null,
      error: null,
    }),
    then: (resolve: (v: { data: unknown; error: null }) => unknown) =>
      Promise.resolve({
        data: name === 'contacts' ? state.updatedRows : [],
        error: null,
      }).then(resolve),
  };
  return builder;
}

import { POST } from './route';

const approve = (body?: Record<string, unknown>) =>
  POST(
    new NextRequest('http://test/api/contacts/c1/approve', {
      method: 'POST',
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    {
      params: Promise.resolve({ id: 'c1' }),
    }
  );

const PICKED = '7d0c2a54-3a8e-4a57-9c1e-2f0b6f1d9e11';
const CONTACT = { ...state.contact };
const PROPERTY = { ...state.property };

beforeEach(() => {
  state.contactUpdates = [];
  state.conversationUpdates = [];
  state.unavailable = null;
  state.details = [];
  state.inquiries = [];
  state.updatedRows = [{ id: 'c1' }];
  state.contactReads = [];
  state.contact = { ...CONTACT };
  state.property = { ...PROPERTY };
});

describe('POST /api/contacts/[id]/approve', () => {
  it('approves and sends the details of an available listing', async () => {
    const res = await approve();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(state.contactUpdates[0]).toMatchObject({ status: 'active' });
    expect(state.details).toHaveLength(1);
    expect(body.data).toMatchObject({
      approved: true,
      sent: true,
      channel: 'freeform',
      conversation_id: 'conv-1',
    });
    expect(body.data.unavailable).toBeUndefined();
    expect(state.conversationUpdates[0]).toMatchObject({ status: 'open' });
  });

  it('[CTM-026] answers a repeat approval of an approved lead without writing or sending again', async () => {
    state.contact = { ...CONTACT, status: 'active' };
    const res = await approve();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data).toEqual({
      approved: true,
      sent: false,
      already_approved: true,
    });
    expect(state.contactUpdates).toEqual([]);
    expect(state.details).toEqual([]);
    expect(state.conversationUpdates).toEqual([]);
  });

  it('[CTM-026] sends nothing when a concurrent approval flipped the lead between the read and the write', async () => {
    state.updatedRows = [];
    state.contactReads = [{ ...CONTACT }, { ...CONTACT, status: 'active' }];
    const res = await approve();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data).toEqual({
      approved: true,
      sent: false,
      already_approved: true,
    });
    expect(state.details).toEqual([]);
  });

  it('[CTM-026] still refuses a write the policy blocked on a lead that is pending review', async () => {
    state.updatedRows = [];
    const res = await approve();
    expect(res.status).toBe(403);
    expect(state.details).toEqual([]);
  });

  it('[CTM-017] links the listing the agent picked, leaves the enquiry to the database trigger and sends its details', async () => {
    state.contact = { ...CONTACT, last_inquired_property_id: null };
    const res = await approve({ property_id: PICKED });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(state.contactUpdates[0]).toMatchObject({
      status: 'active',
      last_inquired_property_id: PICKED,
    });
    expect(state.inquiries).toEqual([]);
    expect(state.details).toHaveLength(1);
    expect(body.data).toMatchObject({ approved: true, sent: true });
  });

  it('[CTM-017] keeps the listing a lead already has when a pick arrives from a stale prompt', async () => {
    const res = await approve({ property_id: PICKED });
    expect(res.status).toBe(200);
    expect(state.contactUpdates[0]).toEqual(
      expect.not.objectContaining({
        last_inquired_property_id: expect.anything(),
      })
    );
    expect(state.details).toHaveLength(1);
  });

  it('[CTM-017] refuses a picked listing outside the account before approving', async () => {
    state.contact = { ...CONTACT, last_inquired_property_id: null };
    state.property = null;
    const res = await approve({ property_id: PICKED });
    expect(res.status).toBe(404);
    expect(state.contactUpdates).toEqual([]);
    expect(state.inquiries).toEqual([]);
    expect(state.details).toEqual([]);
  });

  it('[CTM-017] approves a lead with no listing and no pick, sending nothing', async () => {
    state.contact = { ...CONTACT, last_inquired_property_id: null };
    const res = await approve();
    const body = await res.json();
    expect(state.contactUpdates[0]).toEqual(
      expect.not.objectContaining({
        last_inquired_property_id: expect.anything(),
      })
    );
    expect(state.details).toEqual([]);
    expect(body.data).toEqual({ approved: true, sent: false });
  });

  it('[CNV-008] sends the regret instead of the details when the listing has left the market', async () => {
    state.unavailable = {
      status: 'Under Contract',
      label: 'Under contract',
      notice: 'freeform',
      conversationId: 'conv-1',
      message:
        'Hi Ali, thank you for your interest … Browse every live listing any time: https://aryavarta.convoreal.com/?v=c1',
    };
    const res = await approve();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(state.contactUpdates[0]).toMatchObject({ status: 'active' });
    expect(state.details).toEqual([]);
    expect(body.data).toMatchObject({
      approved: true,
      sent: true,
      channel: 'freeform',
      conversation_id: 'conv-1',
      details_message: state.unavailable.message,
      unavailable: {
        status: 'Under Contract',
        label: 'Under contract',
        notice: 'freeform',
      },
    });
    expect(body.data.send_error).toBeUndefined();
    expect(state.conversationUpdates[0]).toMatchObject({ status: 'open' });
  });

  it('[CNV-008] reports a lead who already holds the regret as approved with nothing sent', async () => {
    state.unavailable = {
      status: 'Sold',
      label: 'Sold',
      notice: 'already_told',
      conversationId: 'conv-1',
      message: 'Hi Ali, …',
    };
    const body = await (await approve()).json();
    expect(state.details).toEqual([]);
    expect(body.data).toMatchObject({
      approved: true,
      sent: false,
      unavailable: { notice: 'already_told' },
    });
    expect(body.data.channel).toBeUndefined();
    expect(body.data.send_error).toBeUndefined();
  });

  it('[CNV-008] carries a failed regret as a send error beside the approval, never as a 5xx', async () => {
    state.unavailable = {
      status: 'Off Market',
      label: 'Off market',
      notice: 'failed',
      conversationId: null,
      message: 'Hi Ali, …',
    };
    const res = await approve();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data).toMatchObject({
      approved: true,
      sent: false,
      conversation_id: null,
      unavailable: { notice: 'failed' },
    });
    expect(body.data.send_error).toBeTruthy();
    expect(state.conversationUpdates).toEqual([]);
  });
});
