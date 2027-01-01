import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase, withFailingTable } from '@/test/memory-supabase';
import { ENQUIRY_NOTICE_TEMPLATE_NAME } from '@/lib/whatsapp/enquiry-notice-template';

const db = vi.hoisted(() => ({ client: {} as object }));
const send = vi.hoisted(() => vi.fn());

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => db.client }));
vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: send,
}));
vi.mock('@/lib/notifications/create', () => ({ createNotification: vi.fn() }));

import { sendBroadcastRecipients } from './sender';

const HELD_AT = '2026-12-30T05:00:00.000Z';
const NOTE =
  'This user is looking for 4 BHK Villa in Whitefield and has viewed your contact details.';

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;

function listing(id: string, title: string, overrides: Row = {}): Row {
  return {
    id,
    account_id: 'a1',
    title,
    type: 'Villa',
    status: 'Available',
    moderation_hold_at: null,
    ...overrides,
  };
}

function campaignTo(...enquired: (string | null)[]) {
  tables = {
    broadcasts: [
      {
        id: 'b1',
        account_id: 'a1',
        status: 'sending',
        template_name: ENQUIRY_NOTICE_TEMPLATE_NAME,
        template_language: 'en_US',
        template_variables: {},
      },
    ],
    broadcast_recipients: enquired.map((_, i) => ({
      id: `r${i + 1}`,
      broadcast_id: 'b1',
      contact_id: `c${i + 1}`,
      status: 'sending',
    })),
    contacts: enquired.map((propertyId, i) => ({
      id: `c${i + 1}`,
      account_id: 'a1',
      name: 'Asha',
      phone: `+91980000000${i + 1}`,
      last_inquired_property_id: propertyId,
    })),
    accounts: [{ id: 'a1', name: 'Invented Realty' }],
    message_templates: [
      {
        id: 't1',
        account_id: 'a1',
        name: ENQUIRY_NOTICE_TEMPLATE_NAME,
        language: 'en_US',
        status: 'APPROVED',
        body_text: 'Hi {{1}}, this is {{2}} about {{3}}.',
      },
    ],
    contact_notes: [],
    properties: [listing('p1', 'Invented Villa'), listing('p2', 'Other House')],
  };
  db.client = memorySupabase(tables, {
    claim_broadcast_dispatch: () => true,
    claim_broadcast_recipients: () =>
      tables.broadcast_recipients.map((row) => ({ ...row })),
  });
}

const run = () => sendBroadcastRecipients('b1', 'a1', 'u1');
const sentText = () => send.mock.calls.map(([args]) => args.text as string);
const outcome = (id: string) =>
  tables.broadcast_recipients.find((row) => row.id === id);

beforeEach(() => {
  send.mockReset().mockResolvedValue({ success: true, whatsappMessageId: 'w' });
});

describe('[SAF-005] an enquiry notice campaign and a hidden listing', () => {
  it('sends the notice for a listing that is not hidden', async () => {
    campaignTo('p1', 'p2');
    await run();
    expect(sentText()).toEqual([
      expect.stringContaining('Invented Villa'),
      expect.stringContaining('Other House'),
    ]);
    expect(outcome('r1')).toMatchObject({ status: 'sent' });
  });

  it('skips only the leads whose listing is hidden, and says why', async () => {
    campaignTo('p1', 'p2');
    tables.properties[0].moderation_hold_at = HELD_AT;
    await run();
    expect(sentText()).toEqual([expect.stringContaining('Other House')]);
    expect(outcome('r1')).toMatchObject({
      status: 'failed',
      error_message: expect.stringContaining('ConvoReal has hidden'),
    });
    expect(outcome('r2')).toMatchObject({ status: 'sent' });
  });

  it("does not fall back to the portal's wording of the enquiry", async () => {
    campaignTo('p1');
    tables.properties[0].moderation_hold_at = HELD_AT;
    tables.contact_notes = [
      { id: 'n1', account_id: 'a1', contact_id: 'c1', note_text: NOTE },
    ];
    await run();
    expect(send).not.toHaveBeenCalled();
  });

  it('still uses that wording when the listing was deleted', async () => {
    campaignTo('gone');
    tables.contact_notes = [
      { id: 'n1', account_id: 'a1', contact_id: 'c1', note_text: NOTE },
    ];
    await run();
    expect(sentText()).toEqual([expect.stringContaining('Whitefield')]);
  });

  it('stops when the hold is placed partway through the batch', async () => {
    campaignTo('p1', 'p1', 'p1');
    send.mockImplementation(async () => {
      tables.properties[0].moderation_hold_at = HELD_AT;
      return { success: true, whatsappMessageId: 'w' };
    });
    await run();
    expect(send).toHaveBeenCalledTimes(1);
    expect(tables.broadcast_recipients.map((row) => row.status)).toEqual([
      'sent',
      'failed',
      'failed',
    ]);
  });

  it('sends nothing when the listing cannot be read, and points to Retry failed', async () => {
    campaignTo('p1');
    tables.contact_notes = [
      { id: 'n1', account_id: 'a1', contact_id: 'c1', note_text: NOTE },
    ];
    db.client = withFailingTable(
      db.client as ReturnType<typeof memorySupabase>,
      'properties'
    );
    await run();
    expect(send).not.toHaveBeenCalled();
    expect(outcome('r1')).toMatchObject({
      status: 'failed',
      error_message: expect.stringContaining('Retry failed'),
    });
  });

  it('goes out on a retry once the hold is lifted', async () => {
    campaignTo('p1');
    tables.properties[0].moderation_hold_at = HELD_AT;
    await run();
    expect(send).not.toHaveBeenCalled();
    tables.properties[0].moderation_hold_at = null;
    await run();
    expect(sentText()).toEqual([expect.stringContaining('Invented Villa')]);
    expect(outcome('r1')).toMatchObject({
      status: 'sent',
      error_message: null,
    });
  });
});
