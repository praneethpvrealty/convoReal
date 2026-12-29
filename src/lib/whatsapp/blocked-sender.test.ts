import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { memorySupabase, withFailingTable } from '@/test/memory-supabase';

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  failing: null as string | null,
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const db = memorySupabase(state.tables);
    return state.failing ? withFailingTable(db, state.failing) : db;
  },
}));
vi.mock('@/lib/whatsapp/encryption', async (original) => ({
  ...(await original<typeof import('@/lib/whatsapp/encryption')>()),
  decrypt: () => 'token',
}));
vi.mock('@/lib/whatsapp/serialized-inbound', () => ({
  runSerializedInbound: async () => {},
  isEarliestCustomerMessage: async () => false,
}));

import {
  blockedPhoneResponse,
  isBlockedPhone,
} from '@/lib/contacts/blocked-phone';
import { processWebhook } from '@/lib/whatsapp/webhook-handler';

const inbound = () =>
  processWebhook({
    entry: [
      {
        id: 'waba',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '1', phone_number_id: 'pn-1' },
              contacts: [{ wa_id: '919800000000', profile: { name: 'Lead' } }],
              messages: [
                {
                  id: 'wamid.1',
                  from: '919800000000',
                  timestamp: '1',
                  type: 'text',
                  text: { body: 'abuse' },
                },
              ],
            },
          },
        ],
      },
    ],
  } as unknown as Parameters<typeof processWebhook>[0]);

const withContact = (blockedAt: string | null) => {
  state.tables = {
    accounts: [{ id: 'acc-1', status: 'active' }],
    whatsapp_config: [
      {
        account_id: 'acc-1',
        user_id: 'user-1',
        phone_number_id: 'pn-1',
        access_token: 'x',
      },
    ],
    contacts: [
      {
        id: 'c1',
        account_id: 'acc-1',
        name: 'Lead',
        phone: '919800000000',
        is_merged: false,
        blocked_at: blockedAt,
      },
    ],
  };
};

describe('[SAF-003] a blocked sender', () => {
  beforeEach(() => {
    state.failing = null;
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('leaves no conversation and no message behind', async () => {
    withContact('2026-12-29T00:00:00Z');
    await inbound();
    expect(state.tables.conversations ?? []).toEqual([]);
    expect(state.tables.messages ?? []).toEqual([]);
  });

  it('is told apart from any other sender, whose message is saved', async () => {
    withContact(null);
    await inbound();
    expect(state.tables.conversations).toHaveLength(1);
    expect(state.tables.messages).toEqual([
      expect.objectContaining({ content_text: 'abuse' }),
    ]);
  });

  it('is recognised on a public form however the number is typed', async () => {
    withContact('2026-12-29T00:00:00Z');
    const blocked = (account: string, phone: string) =>
      isBlockedPhone(memorySupabase(state.tables) as never, account, phone);
    expect(await blocked('acc-1', '+91 98000 00000')).toBe(true);
    expect(await blocked('acc-1', '+91 98000 00001')).toBe(false);
    expect(await blocked('acc-2', '+91 98000 00000')).toBe(false);
  });

  it('is recognised on another number saved for them', async () => {
    withContact('2026-12-29T00:00:00Z');
    Object.assign(state.tables.contacts[0], {
      phone: '919811111111',
      secondary_phones: ['+91 98000 00000'],
    });
    const answer = await blockedPhoneResponse(
      memorySupabase(state.tables) as never,
      'acc-1',
      '919800000000'
    );
    expect(answer?.status).toBe(403);
    await inbound();
    expect(state.tables.contacts).toHaveLength(1);
    expect(state.tables.messages ?? []).toEqual([]);
  });

  it('is not let through when the block cannot be checked', async () => {
    withContact(null);
    const answer = await blockedPhoneResponse(
      withFailingTable(memorySupabase(state.tables), 'contacts') as never,
      'acc-1',
      '919800000000'
    );
    expect(answer?.status).toBe(503);
  });

  it.each(['accounts', 'contacts'])(
    'fails the webhook, so the queue tries again, when %s cannot be read',
    async (table) => {
      withContact(null);
      state.failing = table;
      await expect(inbound()).rejects.toThrow('db down');
      expect(state.tables.messages ?? []).toEqual([]);
    }
  );
});

describe('[SAF-003] every public form that takes a phone number', () => {
  it.each([
    'inquiry',
    'requirements',
    'properties/[id]/document-request',
    'properties/[id]/location-request',
    'properties/[id]/reshare-link',
  ])('checks the block in /api/public/%s', (route) => {
    const source = readFileSync(
      join(process.cwd(), 'src/app/api/public', route, 'route.ts'),
      'utf8'
    );
    expect(source).toMatch(
      /const blocked = await blockedPhoneResponse\([^;]*\);\s*if \(blocked\) return blocked;/
    );
  });
});
