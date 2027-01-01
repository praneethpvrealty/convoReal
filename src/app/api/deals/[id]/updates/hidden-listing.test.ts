import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  db: null as unknown,
  sends: [] as Record<string, unknown>[],
}));

vi.mock('@/lib/auth/account', () => ({
  requireRole: vi.fn(),
  requireWriteRole: async () => ({
    supabase: h.db,
    accountId: 'acc-1',
    userId: 'user-1',
  }),
  toErrorResponse: (err: unknown) =>
    Response.json({ error: String(err) }, { status: 500 }),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => h.db }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: vi.fn(),
  RATE_LIMITS: { adminAction: {} },
}));
vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: async (args: Record<string, unknown>) => {
    h.sends.push(args);
    return { success: true, messageId: 'm-1' };
  },
}));

import { POST as preview } from './preview/route';
import { POST as publish } from './route';

const TITLE = 'Lotus Court Villa';

function seed(opts: { hidden: boolean; windowOpen: boolean }) {
  h.sends = [];
  const tables: Record<string, Row[]> = {
    accounts: [{ id: 'acc-1', name: 'Acme Homes' }],
    profiles: [
      { user_id: 'user-1', account_id: 'acc-1', full_name: 'Meera Iyer' },
    ],
    deals: [
      {
        id: 'deal-1',
        account_id: 'acc-1',
        title: `Asha Rao, ${TITLE}`,
        contact_id: 'c-1',
        stage: { name: 'Registration' },
        property: {
          title: TITLE,
          unit_no: null,
          moderation_hold_at: opts.hidden ? '2026-12-30T05:00:00.000Z' : null,
        },
      },
    ],
    deal_stakeholders: [
      {
        id: 'st-1',
        account_id: 'acc-1',
        deal_id: 'deal-1',
        contact_id: 'c-1',
        name: 'Asha Rao',
        phone: '+919811111111',
        email: null,
        side: 'buyer',
        role: 'buyer',
      },
    ],
    contacts: [
      {
        id: 'c-1',
        account_id: 'acc-1',
        name: 'Asha Rao',
        phone: '+919811111111',
      },
    ],
    conversations: [{ id: 'conv-1', account_id: 'acc-1', contact_id: 'c-1' }],
    messages: opts.windowOpen
      ? [
          {
            id: 'm-0',
            conversation_id: 'conv-1',
            sender_type: 'customer',
            created_at: new Date().toISOString(),
          },
        ]
      : [],
    message_templates: [
      {
        id: 't-1',
        account_id: 'acc-1',
        name: 'purchase_progress_notice',
        status: 'APPROVED',
        category: 'UTILITY',
        language: 'en_US',
        body_text: 'Hi {{1}}, {{2}}. Property: {{3}} Current step: {{4}}',
      },
    ],
  };
  h.db = memorySupabase(tables);
}

const post = (route: typeof publish) =>
  route(
    new Request('http://test/api/deals/deal-1/updates', {
      method: 'POST',
      body: JSON.stringify({
        headline: 'Token received',
        visibility: 'buyer_side',
        recipients: [{ stakeholder_id: 'st-1', channel: 'engine_whatsapp' }],
      }),
    }),
    { params: Promise.resolve({ id: 'deal-1' }) }
  );

beforeEach(() => {
  h.sends = [];
});

describe('[SAF-005] a progress update on a deal whose listing is hidden', () => {
  it.each([
    ['free-form, inside the 24-hour window', true],
    ['on the approved template, outside it', false],
  ])('reaches the buyer without naming the listing, %s', async (_how, open) => {
    seed({ hidden: false, windowOpen: open });
    expect((await post(publish)).status).toBe(201);
    expect(h.sends).toHaveLength(1);
    expect(JSON.stringify(h.sends[0])).toContain(TITLE);

    seed({ hidden: true, windowOpen: open });
    expect((await post(publish)).status).toBe(201);
    expect(h.sends).toHaveLength(1);
    expect(h.sends[0].kind).toBe(open ? 'text' : 'template');
    expect(h.sends[0].text).toContain('your property');
    expect(h.sends[0].text).toContain('Token received');
    expect(JSON.stringify(h.sends[0])).not.toContain('Lotus Court');
  });

  it('shows the agent the same wording in the preview', async () => {
    seed({ hidden: true, windowOpen: true });
    const res = await post(preview);
    const body = JSON.stringify(await res.json());
    expect(res.status).toBe(200);
    expect(body).toContain('an update on your property from Acme Homes');
    expect(body).not.toContain('Lotus Court');
    expect(h.sends).toEqual([]);
  });
});
