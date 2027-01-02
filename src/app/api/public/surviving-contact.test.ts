import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const PROPERTY = '22222222-2222-4222-8222-222222222222';
const PARENT = '33333333-3333-4333-8333-333333333333';
const PHONE = '+919876543210';

let tables: Record<string, Record<string, unknown>[]>;

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: () => undefined,
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => memorySupabase(tables),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
}));
vi.mock('@/lib/inventory/location-requests', () => ({
  hasReshareLink: async () => false,
  notifyOwnerQueue: async () => undefined,
  requestConsentFromContact: async () => true,
  buildReshareUrl: ({ contactId }: { contactId: string }) =>
    `https://example.com/?v=${contactId}`,
  buildReshareLinkMessage: () => 'link',
  recordReshareLink: async () => undefined,
}));
vi.mock('@/lib/inventory/document-requests', () => ({
  notifyDocumentRequestOwner: async () => undefined,
}));
vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: async () => ({ success: false }),
}));
vi.mock('@/app/api/leads/email-webhook/db-utils', () => ({
  assignTagsToContact: async () => undefined,
}));

import { POST as requestLocation } from './properties/[id]/location-request/route';
import { POST as requestDocuments } from './properties/[id]/document-request/route';
import { POST as reshare } from './properties/[id]/reshare-link/route';
import { POST as submitRequirements } from './requirements/route';

const request = (body: Record<string, unknown>) =>
  new Request('http://localhost/api/public', {
    method: 'POST',
    body: JSON.stringify(body),
  });
const context = { params: Promise.resolve({ id: PROPERTY }) };
const requester = {
  requester_name: 'Abhishek',
  requester_phone: PHONE,
  account_id: ACCOUNT,
};
const contactIds = () => tables.contacts.map((contact) => contact.id);

beforeEach(() => {
  tables = {
    accounts: [{ id: ACCOUNT, owner_user_id: 'owner' }],
    properties: [
      {
        id: PROPERTY,
        account_id: ACCOUNT,
        title: 'Corner plot',
        user_id: 'owner',
        is_published: true,
        showcase_visibility: 'public',
      },
    ],
    contacts: [
      {
        id: 'merged-away',
        account_id: ACCOUNT,
        phone: PHONE,
        name: 'Old copy',
        created_at: '2026-10-01T00:00:00Z',
        is_merged: true,
        merged_into_id: 'survivor',
      },
      {
        id: 'survivor',
        account_id: ACCOUNT,
        phone: PHONE,
        name: 'Abhishek',
        email: 'kept@example.com',
        buyer_alerts_consent: 'declined',
        created_at: '2026-11-01T00:00:00Z',
        is_merged: false,
        merged_into_id: null,
      },
      {
        id: PARENT,
        account_id: ACCOUNT,
        phone: '+919800000001',
        created_at: '2026-09-01T00:00:00Z',
        is_merged: false,
        merged_into_id: null,
      },
    ],
    conversations: [
      {
        id: 'thread',
        account_id: ACCOUNT,
        contact_id: 'survivor',
        unread_count: 0,
        created_at: '2026-11-01T00:00:00Z',
      },
    ],
  };
});

describe('[INB-075] a public form from a number with a merged-away contact', () => {
  it('files a location request on the surviving contact and its thread', async () => {
    const res = await requestLocation(request(requester), context);
    expect(res.status).toBe(200);
    expect(tables.property_location_requests[0].contact_id).toBe('survivor');
    expect(tables.conversations).toHaveLength(1);
    expect(tables.messages[0].conversation_id).toBe('thread');
  });

  it('files a document request in the surviving contact thread', async () => {
    const res = await requestDocuments(request(requester), context);
    expect(res.status).toBe(200);
    expect(tables.conversations).toHaveLength(1);
    expect(tables.messages[0].conversation_id).toBe('thread');
  });

  it('attributes a re-shared link to the surviving contact', async () => {
    const res = await reshare(
      request({
        name: 'Abhishek',
        phone: PHONE,
        account_id: ACCOUNT,
        via_contact_id: PARENT,
      }),
      context
    );
    expect((await res.json()).link).toContain('v=survivor');
    expect(contactIds()).toEqual(['merged-away', 'survivor', PARENT]);
  });

  it('saves requirements on the surviving contact, keeping its email and its refusal of alerts', async () => {
    const res = await submitRequirements(
      request({
        accountId: ACCOUNT,
        phone: PHONE,
        name: 'Someone',
        email: 'new@example.com',
        notes: 'Needs a corner plot',
        alertsConsent: true,
      })
    );
    expect(res.status).toBe(200);
    const [old, survivor] = tables.contacts;
    expect(survivor).toMatchObject({
      name: 'Abhishek',
      email: 'kept@example.com',
      requirements: 'Needs a corner plot',
      buyer_alerts_consent: 'declined',
    });
    expect(old.requirements).toBeUndefined();
  });
});
