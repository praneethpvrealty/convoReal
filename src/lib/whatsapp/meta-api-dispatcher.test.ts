import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DO_NOT_CONTACT_BLOCKED_MESSAGE } from '@/lib/contacts/do-not-contact';
import { encrypt } from './encryption';
import { isReengagementError } from './customer-window';
import { isChainOnlyBlockedError } from '@/lib/contacts/chain-only';
import { createHash } from 'node:crypto';

const writeJourneyEventMock = vi.fn();

vi.mock('@/lib/journey/events', () => ({
  writeJourneyEvent: writeJourneyEventMock,
}));

/**
 * Regression test for a real production incident: system-initiated
 * sends (no acting user — cron digests, bot replies) create a fresh
 * `conversations`/`contacts` row with `user_id: null`, but that column
 * is still NOT NULL (a legacy holdover from the pre-account tenancy
 * model — see migration 017_account_sharing.sql). Every send to a
 * contact without an existing conversation blew up with:
 *   "null value in column "user_id" of relation "conversations"
 *    violates not-null constraint"
 * Fixed by falling back to the account's owner_user_id instead of null.
 */

const ACCOUNT_ID = 'acc-1';
const OWNER_USER_ID = 'owner-1';
const CONTACT_ID = 'contact-1';

type Row = Record<string, unknown>;

function makeDb(
  overrides: {
    existingConversation?: Row | null;
    duplicateMessage?: Row | null;
    /** When the contact last messaged in. Defaults to "just now" so the
     *  24-hour window is open — the ordinary case for a bot reply. Pass
     *  null to model a contact who has never messaged. */
    lastInboundAt?: string | null;
    integrationType?: string;
    /** Marks the contact as a re-share chain intermediary (migration
     *  215) rather than a lead of this account. */
    chainOnly?: boolean;
    isDead?: boolean;
    isArchived?: boolean;
    doNotContact?: boolean;
    phoneRows?: Row[];
    contactLookupErrors?: number;
    configLookupErrors?: number;
    journeyItems?: Row[];
    journeyEventInsertError?: { code?: string; message?: string };
    /** A standing Marketing pause on the contact (131049 / 130472). */
    marketingSuppressedUntil?: string | null;
    marketingSuppressionCode?: number | null;
    /** Rows the swap lookup finds for the template name. */
    templateVariants?: Row[];
    messageInsertError?: { message: string };
    /** Contact rows by id, served ahead of the default contact. */
    contactRows?: Record<string, Row>;
  } = {}
) {
  const inserts: Record<string, Row[]> = {
    conversations: [],
    messages: [],
    journey_events: [],
  };
  const updates: Record<string, Row[]> = {};
  const lastInboundAt =
    overrides.lastInboundAt === undefined
      ? new Date().toISOString()
      : overrides.lastInboundAt;
  let contactLookupCount = 0;
  let configLookupCount = 0;

  function builder(table: string) {
    const filters: Record<string, unknown> = {};
    const excluded: Record<string, unknown> = {};
    const b: Record<string, unknown> = {
      select: () => b,
      eq: (column: string, value: unknown) => {
        filters[column] = value;
        return b;
      },
      neq: (column: string, value: unknown) => {
        excluded[column] = value;
        return b;
      },
      like: () => b,
      gte: () => b,
      order: () => b,
      limit: () => b,
      update: (payload: Row) => {
        updates[table] = updates[table] || [];
        updates[table].push(payload);
        return b;
      },
      insert: (payload: Row) => {
        inserts[table] = inserts[table] || [];
        inserts[table].push(payload);
        return b;
      },
      maybeSingle: () => {
        if (table === 'whatsapp_config') {
          configLookupCount += 1;
          if (configLookupCount <= (overrides.configLookupErrors ?? 0)) {
            return Promise.resolve({
              data: null,
              error: {
                code: 'PGRST000',
                message: 'transient connection error',
              },
            });
          }
          return Promise.resolve({
            data: {
              account_id: ACCOUNT_ID,
              integration_type: overrides.integrationType ?? 'official_api',
              phone_number_id: '1029384756',
              access_token: encrypt('test-access-token'),
            },
            error: null,
          });
        }
        if (table === 'accounts') {
          return Promise.resolve({
            data: { owner_user_id: OWNER_USER_ID },
            error: null,
          });
        }
        if (table === 'conversations') {
          return Promise.resolve({
            data: overrides.existingConversation ?? null,
            error: null,
          });
        }
        if (table === 'contacts') {
          contactLookupCount += 1;
          if (contactLookupCount <= (overrides.contactLookupErrors ?? 0)) {
            return Promise.resolve({
              data: null,
              error: {
                code: 'PGRST000',
                message: 'transient connection error',
              },
            });
          }
          const row = overrides.contactRows?.[String(filters.id)];
          if (row) {
            return Promise.resolve({
              data: {
                phone: '+919876543210',
                name: 'Narendra',
                salutation: null,
                chain_only: false,
                is_dead: false,
                is_archived: false,
                whatsapp_marketing_suppressed_until: null,
                whatsapp_marketing_suppression_code: null,
                is_merged: false,
                merged_into_id: null,
                ...row,
              },
              error: null,
            });
          }
          return Promise.resolve({
            data: {
              id: CONTACT_ID,
              phone: '+919876543210',
              name: 'Sajjen',
              salutation: null,
              chain_only: overrides.chainOnly ?? false,
              is_dead: overrides.isDead ?? false,
              is_archived: overrides.isArchived ?? false,
              do_not_contact: overrides.doNotContact ?? false,
              whatsapp_marketing_suppressed_until:
                overrides.marketingSuppressedUntil ?? null,
              whatsapp_marketing_suppression_code:
                overrides.marketingSuppressionCode ?? null,
            },
            error: null,
          });
        }
        if (table === 'messages') {
          // The window lookup is the only messages query filtered on an
          // inbound sender; everything else is the duplicate guard.
          if (filters.sender_type === 'customer') {
            return Promise.resolve({
              data: lastInboundAt ? { created_at: lastInboundAt } : null,
              error: null,
            });
          }
          const candidate = overrides.duplicateMessage ?? null;
          const filteredOut =
            candidate !== null &&
            Object.entries(excluded).some(
              ([column, value]) => candidate[column] === value
            );
          return Promise.resolve({
            data: filteredOut ? null : candidate,
            error: null,
          });
        }
        return Promise.resolve({ data: null, error: null });
      },
      then: (resolve: (v: { data: unknown; error: unknown }) => unknown) => {
        if (table === 'message_templates') {
          return Promise.resolve({
            data: overrides.templateVariants ?? [],
            error: null,
          }).then(resolve);
        }
        if (table === 'journey_items') {
          return Promise.resolve({
            data: overrides.journeyItems ?? [],
            error: null,
          }).then(resolve);
        }
        if (table === 'contacts' && overrides.phoneRows) {
          return Promise.resolve({
            data: overrides.phoneRows,
            error: null,
          }).then(resolve);
        }
        return Promise.resolve({ data: null, error: null }).then(resolve);
      },
      single: () => {
        if (table === 'conversations') {
          const inserted = inserts.conversations.at(-1);
          return Promise.resolve({
            data: { id: 'conv-new', ...inserted },
            error: null,
          });
        }
        if (table === 'messages') {
          if (overrides.messageInsertError) {
            return Promise.resolve({
              data: null,
              error: overrides.messageInsertError,
            });
          }
          const inserted = inserts.messages.at(-1);
          return Promise.resolve({
            data: { id: 'msg-new', ...inserted },
            error: null,
          });
        }
        if (table === 'journey_events') {
          const inserted = inserts.journey_events.at(-1);
          if (overrides.journeyEventInsertError) {
            return Promise.resolve({
              data: null,
              error: overrides.journeyEventInsertError,
            });
          }

          return Promise.resolve({
            data: inserted
              ? {
                  id: `je-${(inserted as { id?: string } | undefined)?.id ?? '1'}`,
                }
              : { id: 'je-1' },
            error: null,
          });
        }
        return Promise.resolve({ data: null, error: null });
      },
    };
    return b;
  }

  return {
    from: (table: string) => builder(table),
    _inserts: inserts,
    _updates: updates,
  };
}

describe('sendWhatsAppMessageAndPersist', () => {
  it('[INB-044] holds back a bot message to a chat the agent switched the bot off for', async () => {
    const db = makeDb({
      existingConversation: {
        id: 'conv-1',
        bot_paused_at: '2026-10-26T10:30:00.000Z',
      },
    });
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');
    const { BOT_PAUSED_BLOCKED_MESSAGE } =
      await import('@/lib/conversations/bot-pause');

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      userId: 'agent-1',
      contactId: CONTACT_ID,
      conversationId: 'conv-1',
      kind: 'text',
      senderType: 'bot',
      text: 'Nothing live fits this yet',
      customDbClient: db,
    });

    expect(result).toMatchObject({
      success: false,
      error: BOT_PAUSED_BLOCKED_MESSAGE,
    });
    expect(db._inserts.messages).toEqual([]);
  });

  it('[PRP-092] still sends a bot message a person approved while the bot is paused', async () => {
    const db = makeDb({
      existingConversation: {
        id: 'conv-1',
        bot_paused_until: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      },
    });
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');
    const { BOT_PAUSED_BLOCKED_MESSAGE } =
      await import('@/lib/conversations/bot-pause');

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      userId: 'agent-1',
      contactId: CONTACT_ID,
      conversationId: 'conv-1',
      kind: 'text',
      senderType: 'bot',
      text: 'Exact location link',
      bypassBotPause: true,
      customDbClient: db,
    });

    expect(result.error).not.toBe(BOT_PAUSED_BLOCKED_MESSAGE);
    expect(result.success).toBe(true);
  });

  it('[INB-046] pauses the bot for four hours when a person replies', async () => {
    const db = makeDb({ existingConversation: { id: 'conv-1' } });
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');
    const before = Date.now();

    await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      userId: 'agent-1',
      contactId: CONTACT_ID,
      conversationId: 'conv-1',
      kind: 'text',
      senderType: 'agent',
      text: 'Adarsh Palm Meadows',
      pausesBot: true,
      customDbClient: db,
    });

    const until = (db._updates.conversations ?? [])
      .map((u) => u.bot_paused_until)
      .find(Boolean) as string | undefined;
    expect(until).toBeDefined();
    const held = Date.parse(until!) - before;
    expect(held).toBeGreaterThanOrEqual(4 * 60 * 60 * 1000 - 1000);
    expect(held).toBeLessThanOrEqual(4 * 60 * 60 * 1000 + 5000);
  });

  it('[INB-046] leaves the bot alone after an automated agent-labelled send such as a share', async () => {
    const db = makeDb({ existingConversation: { id: 'conv-1' } });
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');

    await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      userId: 'agent-1',
      contactId: CONTACT_ID,
      conversationId: 'conv-1',
      kind: 'text',
      senderType: 'agent',
      text: 'Here is the listing you asked about',
      customDbClient: db,
    });

    expect(
      (db._updates.conversations ?? []).some((u) => 'bot_paused_until' in u)
    ).toBe(false);
  });

  it('[INB-044] still sends the agent’s own reply while the bot is off', async () => {
    const db = makeDb({
      existingConversation: {
        id: 'conv-1',
        bot_paused_at: '2026-10-26T10:30:00.000Z',
      },
    });
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      userId: 'agent-1',
      contactId: CONTACT_ID,
      conversationId: 'conv-1',
      kind: 'text',
      senderType: 'agent',
      text: 'Adarsh Palm Meadows',
      customDbClient: db,
    });

    expect(result.success).toBe(true);
    expect(db._inserts.messages).toEqual([
      expect.objectContaining({ sender_type: 'agent' }),
    ]);
  });

  beforeEach(() => {
    writeJourneyEventMock.mockReset();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ messages: [{ id: 'wamid.123' }] }), {
            status: 200,
          })
      )
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Meta blocks Marketing to a capped or experiment-group recipient but
  // still delivers Utility, and it downgrades some translations while
  // the English original stays Utility. Every send path meets here, so
  // this is where the swap has to happen.
  const PAUSED_UNTIL = '2099-01-01T00:00:00.000Z';
  const KANNADA_MARKETING = {
    name: 'property_requirement_review',
    language: 'kn',
    category: 'Marketing',
    status: 'APPROVED',
    body_text: 'ನಮಸ್ಕಾರ {{1}}',
    header_type: null,
  };
  const ENGLISH_UTILITY = {
    name: 'property_requirement_review',
    language: 'en_US',
    category: 'Utility',
    status: 'APPROVED',
    body_text: 'Hello {{1}}',
    header_type: null,
  };

  const mergedChain = (aliasRow: Row = {}, winnerRow: Row = {}) => ({
    [CONTACT_ID]: {
      id: CONTACT_ID,
      is_merged: true,
      merged_into_id: 'middle-1',
      ...aliasRow,
    },
    'middle-1': { id: 'middle-1', is_merged: true, merged_into_id: 'winner-1' },
    'winner-1': { id: 'winner-1', ...winnerRow },
  });

  it('[CTM-001] sends to a merged contact through the contact that survived its merge chain', async () => {
    const db = makeDb({ contactRows: mergedChain() });
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      userId: 'agent-1',
      contactId: CONTACT_ID,
      conversationId: 'conv-of-merged-contact',
      kind: 'text',
      senderType: 'bot',
      text: 'Hello',
      customDbClient: db,
    });

    expect(result.success).toBe(true);
    expect(db._inserts.conversations).toEqual([
      expect.objectContaining({ contact_id: 'winner-1' }),
    ]);
    expect(db._inserts.messages).toEqual([
      expect.objectContaining({ conversation_id: 'conv-new' }),
    ]);
    const body = JSON.parse(
      (vi.mocked(fetch).mock.calls.at(-1)?.[1] as { body: string }).body
    );
    expect(body.to).toBe('919876543210');
  });

  it('[CTM-001] keeps a merged contact on another number in its own thread', async () => {
    const db = makeDb({
      contactRows: mergedChain({ phone: '+919845551375' }),
    });
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      userId: 'agent-1',
      contactId: CONTACT_ID,
      conversationId: 'conv-of-merged-contact',
      kind: 'text',
      senderType: 'bot',
      text: 'Hello',
      customDbClient: db,
    });

    expect(result.success).toBe(true);
    expect(db._inserts.conversations).toEqual([]);
    expect(db._inserts.messages).toEqual([
      expect.objectContaining({ conversation_id: 'conv-of-merged-contact' }),
    ]);
  });

  it('[CTM-001] keeps a merged contact on its own number when the survivor has none', async () => {
    const db = makeDb({
      contactRows: mergedChain({}, { phone: null }),
    });
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      userId: 'agent-1',
      contactId: CONTACT_ID,
      conversationId: 'conv-of-merged-contact',
      kind: 'text',
      senderType: 'bot',
      text: 'Hello',
      customDbClient: db,
    });

    expect(result.success).toBe(true);
    expect(db._inserts.messages).toEqual([
      expect.objectContaining({ conversation_id: 'conv-of-merged-contact' }),
    ]);
  });

  it('[CTM-001] keeps refusing a send addressed to a merged record that was closed', async () => {
    const db = makeDb({ contactRows: mergedChain({ is_dead: true }) });
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      userId: 'agent-1',
      contactId: CONTACT_ID,
      kind: 'text',
      senderType: 'bot',
      text: 'Hello',
      customDbClient: db,
    });

    expect(result.success).toBe(false);
    expect(db._inserts.messages).toEqual([]);
  });

  it('[CTM-001] honours a Marketing pause Meta set on the merged record of the same number', async () => {
    const db = makeDb({
      lastInboundAt: null,
      contactRows: mergedChain({
        whatsapp_marketing_suppressed_until: '2099-01-01T00:00:00.000Z',
        whatsapp_marketing_suppression_code: 130472,
      }),
    });
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      userId: 'agent-1',
      contactId: CONTACT_ID,
      kind: 'template',
      senderType: 'bot',
      templateName: 'property_requirement_review',
      templateLanguage: 'en_US',
      templateParams: ['Narendra'],
      templateRow: {
        name: 'property_requirement_review',
        language: 'en_US',
        category: 'Marketing',
        status: 'APPROVED',
        body_text: 'Hello {{1}}',
        header_type: null,
      },
      customDbClient: db,
    });

    expect(result.success).toBe(false);
    expect(result.errorCode).toBe(130472);
  });

  it('[CLG-006] swaps a paused Marketing send onto the Utility variant', async () => {
    const db = makeDb({
      existingConversation: { id: 'conv-1' },
      lastInboundAt: null,
      marketingSuppressedUntil: PAUSED_UNTIL,
      marketingSuppressionCode: 130472,
      templateVariants: [KANNADA_MARKETING, ENGLISH_UTILITY],
    });
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      userId: 'agent-1',
      contactId: CONTACT_ID,
      kind: 'template',
      senderType: 'agent',
      templateName: 'property_requirement_review',
      templateLanguage: 'kn',
      templateParams: ['Shiva'],
      templateRow: KANNADA_MARKETING,
      customDbClient: db,
    });

    expect(result.success).toBe(true);
    const body = JSON.parse(
      (vi.mocked(fetch).mock.calls.at(-1)?.[1] as { body: string }).body
    );
    expect(body.template.language.code).toBe('en_US');
  });

  it('[CLG-006] refuses the send when no Utility variant fits the parameters', async () => {
    const db = makeDb({
      existingConversation: { id: 'conv-1' },
      lastInboundAt: null,
      marketingSuppressedUntil: PAUSED_UNTIL,
      marketingSuppressionCode: 130472,
      // Utility, but declaring a placeholder the built params cannot fill.
      templateVariants: [
        KANNADA_MARKETING,
        { ...ENGLISH_UTILITY, body_text: 'Hello {{1}}, about {{2}}' },
      ],
    });
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      userId: 'agent-1',
      contactId: CONTACT_ID,
      kind: 'template',
      senderType: 'agent',
      templateName: 'property_requirement_review',
      templateLanguage: 'kn',
      templateParams: ['Shiva'],
      templateRow: KANNADA_MARKETING,
      customDbClient: db,
    });

    expect(result.success).toBe(false);
    expect(result.errorCode).toBe(130472);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('[INB-008] a locally refused send never extends the standing pause', async () => {
    const db = makeDb({
      existingConversation: { id: 'conv-1' },
      lastInboundAt: null,
      marketingSuppressedUntil: PAUSED_UNTIL,
      marketingSuppressionCode: 130472,
      templateVariants: [KANNADA_MARKETING],
    });
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      userId: 'agent-1',
      contactId: CONTACT_ID,
      kind: 'template',
      senderType: 'agent',
      templateName: 'property_requirement_review',
      templateLanguage: 'kn',
      templateParams: ['Shiva'],
      templateRow: KANNADA_MARKETING,
      customDbClient: db,
    });

    expect(result.success).toBe(false);
    expect(result.retryAfter).toBe(PAUSED_UNTIL);
    const contactWrites = (db._updates.contacts ?? []).filter(
      (row) => 'whatsapp_marketing_suppressed_until' in row
    );
    expect(contactWrites).toEqual([]);
  });

  it('logs personal WhatsApp journey events for agent-sent outbound messages', async () => {
    writeJourneyEventMock.mockResolvedValueOnce({
      ok: true,
      duplicate: false,
      eventId: 'je-1',
      error: null,
    });
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');
    const message = 'Hi there';
    const db = makeDb({
      existingConversation: { id: 'conv-existing' },
      journeyItems: [
        {
          id: 'journey-item-1',
          contact_id: CONTACT_ID,
          property_id: 'property-1',
        },
      ],
    });

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      userId: 'agent-1',
      contactId: CONTACT_ID,
      kind: 'text',
      senderType: 'agent',
      text: message,
      customDbClient: db,
    });

    expect(result.success).toBe(true);
    expect(writeJourneyEventMock).toHaveBeenCalledTimes(1);
    expect(writeJourneyEventMock).toHaveBeenCalledWith({
      db,
      accountId: ACCOUNT_ID,
      itemId: 'journey-item-1',
      eventType: 'outbound_whatsapp',
      createdBy: 'agent-1',
      dedupeKey: createHash('sha256')
        .update(`journey-item-1|web|agent-1|${message}`)
        .digest('hex'),
      metadata: {
        channel: 'personal_whatsapp',
        source: 'web',
        sender_type: 'agent',
        sender_id: 'agent-1',
        item_id: 'journey-item-1',
        contact_id: CONTACT_ID,
        property_id: 'property-1',
        conversation_id: 'conv-existing',
        message,
        message_length: message.length,
      },
    });
  });

  it('does not log journey events for non-agent sender types', async () => {
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');
    const db = makeDb({
      existingConversation: { id: 'conv-existing' },
      journeyItems: [
        {
          id: 'journey-item-1',
          contact_id: CONTACT_ID,
          property_id: 'property-1',
        },
      ],
    });

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      userId: 'bot-user',
      contactId: CONTACT_ID,
      kind: 'text',
      senderType: 'bot',
      text: 'Hi there',
      customDbClient: db,
    });

    expect(result.success).toBe(true);
    expect(writeJourneyEventMock).not.toHaveBeenCalled();
  });

  it('treats duplicate personal journey events as non-fatal duplicates', async () => {
    writeJourneyEventMock.mockResolvedValueOnce({
      ok: true,
      duplicate: true,
      eventId: null,
      error: null,
    });
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');
    const message = 'Hi there';
    const db = makeDb({
      existingConversation: { id: 'conv-existing' },
      journeyItems: [
        { id: 'journey-item-1', contact_id: CONTACT_ID, property_id: null },
      ],
    });

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      userId: 'agent-1',
      contactId: CONTACT_ID,
      kind: 'text',
      senderType: 'agent',
      text: message,
      customDbClient: db,
    });

    expect(result.success).toBe(true);
    expect(writeJourneyEventMock).toHaveBeenCalledTimes(1);
    expect(writeJourneyEventMock.mock.calls[0]?.[0].dedupeKey).toBe(
      createHash('sha256')
        .update('journey-item-1|web|agent-1|Hi there')
        .digest('hex')
    );
  });

  it("falls back to the account owner's user_id when no userId is given (system-initiated send)", async () => {
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');
    const db = makeDb();

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      contactId: CONTACT_ID,
      kind: 'text',
      senderType: 'bot',
      text: 'hello',
      customDbClient: db,
    });

    expect(result.success).toBe(true);
    expect(db._inserts.conversations).toHaveLength(1);
    expect(db._inserts.conversations[0]).toMatchObject({
      account_id: ACCOUNT_ID,
      user_id: OWNER_USER_ID,
      contact_id: CONTACT_ID,
    });
  });

  it.each([
    [{ data: { status: 'archived' }, error: null }, 'archived'],
    [{ data: null, error: { message: 'db down' } }, 'status lookup failed'],
  ])(
    '[SAF-006] sends nothing and writes nothing for an archived workspace, or one it cannot check',
    async (answer, reason) => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb();
      const from = db.from.bind(db);
      const accounts = {
        select: () => accounts,
        eq: () => accounts,
        maybeSingle: async () => answer,
      };
      vi.spyOn(db, 'from').mockImplementation(((table: string) =>
        table === 'accounts' ? accounts : from(table)) as never);

      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        toPhone: '919800000001',
        kind: 'text',
        senderType: 'bot',
        text: 'hello',
        customDbClient: db,
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain(reason);
      expect(fetch).not.toHaveBeenCalled();
      expect(db.from).toHaveBeenCalledTimes(1);
    }
  );

  it('uses the given userId directly and never looks up the account owner', async () => {
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');
    const db = makeDb();
    const accountsSpy = vi.spyOn(db, 'from');

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      userId: 'agent-1',
      contactId: CONTACT_ID,
      kind: 'text',
      senderType: 'bot',
      text: 'hello',
      customDbClient: db,
    });

    expect(result.success).toBe(true);
    expect(db._inserts.conversations[0]).toMatchObject({ user_id: 'agent-1' });
    expect(
      accountsSpy.mock.calls.filter(([table]) => table === 'accounts')
    ).toHaveLength(1);
  });

  it('retries one transient contact lookup failure before sending', async () => {
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');
    const db = makeDb({ contactLookupErrors: 1 });

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      contactId: CONTACT_ID,
      kind: 'text',
      senderType: 'agent',
      text: 'hello',
      customDbClient: db,
    });

    expect(result.success).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('retries one transient WhatsApp configuration lookup failure before sending', async () => {
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');
    const db = makeDb({ configLookupErrors: 1 });

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      contactId: CONTACT_ID,
      kind: 'text',
      senderType: 'agent',
      text: 'hello',
      customDbClient: db,
    });

    expect(result.success).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not report a persistent configuration lookup failure as missing setup', async () => {
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');
    const db = makeDb({ configLookupErrors: 2 });

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      contactId: CONTACT_ID,
      kind: 'text',
      senderType: 'agent',
      text: 'hello',
      customDbClient: db,
    });

    expect(result).toEqual({
      success: false,
      error: 'Could not load WhatsApp configuration. Please try again.',
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reuses an existing conversation without creating a new one', async () => {
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');
    const db = makeDb({ existingConversation: { id: 'conv-existing' } });

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      contactId: CONTACT_ID,
      kind: 'text',
      senderType: 'bot',
      text: 'hello',
      customDbClient: db,
    });

    expect(result.success).toBe(true);
    expect(db._inserts.conversations).toHaveLength(0);
  });

  it('skips a duplicate substantial free-text send to the same conversation', async () => {
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');
    const db = makeDb({
      existingConversation: { id: 'conv-existing' },
      duplicateMessage: { id: 'dup-1', message_id: 'wamid.dup' },
    });
    const longText = 'Here are the complete details for the property '.repeat(
      4
    );

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      contactId: CONTACT_ID,
      kind: 'text',
      senderType: 'agent',
      text: longText,
      customDbClient: db,
    });

    expect(result.success).toBe(true);
    expect(result.messageId).toBe('dup-1');
    expect(result.whatsappMessageId).toBe('wamid.dup');
    // No new message row and no Meta call — it was collapsed as a duplicate.
    expect(db._inserts.messages).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('resends text that failed — a message Meta refused is not a duplicate', async () => {
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');
    const db = makeDb({
      existingConversation: { id: 'conv-existing' },
      duplicateMessage: {
        id: 'dup-1',
        message_id: 'wamid.dup',
        status: 'failed',
      },
    });
    const longText = 'Here are the complete details for the property '.repeat(
      4
    );

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      contactId: CONTACT_ID,
      kind: 'text',
      senderType: 'agent',
      text: longText,
      customDbClient: db,
    });

    expect(result.success).toBe(true);
    expect(result.messageId).toBe('msg-new');
    expect(db._inserts.messages).toHaveLength(1);
  });

  describe('reachedMeta', () => {
    const send = async (db: ReturnType<typeof makeDb>) => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      return sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'text',
        senderType: 'agent',
        text: 'A new listing matches your search',
        customDbClient: db,
      });
    };

    it('[RDR-001] reports a failure after Meta accepted the message', async () => {
      const result = await send(
        makeDb({
          existingConversation: { id: 'conv-existing' },
          messageInsertError: { message: 'insert failed' },
        })
      );

      expect(result.success).toBe(false);
      expect(result.reachedMeta).toBe(true);
    });

    it('[RDR-001] reports a request whose outcome is unknown', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          throw new TypeError('fetch failed');
        })
      );
      const result = await send(
        makeDb({ existingConversation: { id: 'conv-existing' } })
      );

      expect(result.success).toBe(false);
      expect(result.reachedMeta).toBe(true);
    });

    it('[RDR-001] reports a success response that could not be read', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('<html>', { status: 200 }))
      );
      const result = await send(
        makeDb({ existingConversation: { id: 'conv-existing' } })
      );

      expect(result.success).toBe(false);
      expect(result.reachedMeta).toBe(true);
    });

    it('[RDR-001] leaves it unset when Meta refused the message', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response(
              JSON.stringify({
                error: { code: 131026, message: 'Message undeliverable' },
              }),
              { status: 400 }
            )
        )
      );
      const result = await send(
        makeDb({ existingConversation: { id: 'conv-existing' } })
      );

      expect(result.success).toBe(false);
      expect(result.reachedMeta).toBeUndefined();
    });
  });

  it("persists the quoted row id, not Meta's wamid", async () => {
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');
    const db = makeDb({ existingConversation: { id: 'conv-existing' } });

    await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      contactId: CONTACT_ID,
      kind: 'text',
      senderType: 'agent',
      text: 'answering that',
      contextMessageId: 'wamid.parent',
      replyToMessageId: '11111111-2222-3333-4444-555555555555',
      customDbClient: db,
    });

    // reply_to_message_id is a UUID self-FK — a wamid there fails the
    // insert once Meta has already delivered the message.
    expect(db._inserts.messages[0].reply_to_message_id).toBe(
      '11111111-2222-3333-4444-555555555555'
    );
  });

  it('does not dedupe short repeated messages (only substantial text)', async () => {
    const { sendWhatsAppMessageAndPersist } =
      await import('./meta-api-dispatcher');
    const db = makeDb({
      existingConversation: { id: 'conv-existing' },
      duplicateMessage: { id: 'dup-1', message_id: 'wamid.dup' },
    });

    const result = await sendWhatsAppMessageAndPersist({
      accountId: ACCOUNT_ID,
      contactId: CONTACT_ID,
      kind: 'text',
      senderType: 'agent',
      text: 'ok',
      customDbClient: db,
    });

    expect(result.success).toBe(true);
    expect(db._inserts.messages).toHaveLength(1);
  });

  /**
   * Meta's 24-hour customer service window, enforced at the one point
   * every sender funnels through. Meta accepts a re-engagement send and
   * fails it asynchronously with 131047, so an unguarded free-form
   * message becomes a delivery-failure bubble in the thread minutes
   * later — automations, flows, reminders and notifications all reach
   * Meta through this function, and none of them checked.
   */
  describe('24-hour customer window', () => {
    const HOURS = 60 * 60 * 1000;

    it('refuses free-form text when the contact last messaged over 24 hours ago', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb({
        existingConversation: { id: 'conv-existing' },
        lastInboundAt: new Date(Date.now() - 30 * HOURS).toISOString(),
      });

      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'text',
        senderType: 'agent',
        text: 'here are the property details',
        customDbClient: db,
      });

      expect(result.success).toBe(false);
      expect(isReengagementError(result.error)).toBe(true);
      expect(fetch).not.toHaveBeenCalled();
      expect(db._inserts.messages).toHaveLength(0);
    });

    it('refuses free-form text when the contact has never messaged in', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb({
        existingConversation: { id: 'conv-existing' },
        lastInboundAt: null,
      });

      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'text',
        senderType: 'bot',
        text: 'hello',
        customDbClient: db,
      });

      expect(result.success).toBe(false);
      expect(isReengagementError(result.error)).toBe(true);
      expect(fetch).not.toHaveBeenCalled();
    });

    it('refuses an interactive card when the contact has never messaged in', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb({
        existingConversation: { id: 'conv-existing' },
        lastInboundAt: null,
      });

      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'interactive',
        senderType: 'bot',
        interactiveType: 'buttons',
        interactiveBody: 'Choose an action',
        interactiveButtons: [{ id: 'send:1', title: 'Send' }],
        customDbClient: db,
      });

      expect(result.success).toBe(false);
      expect(isReengagementError(result.error)).toBe(true);
      expect(fetch).not.toHaveBeenCalled();
    });

    it('sends free-form text while the window is open', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb({
        existingConversation: { id: 'conv-existing' },
        lastInboundAt: new Date(Date.now() - 2 * HOURS).toISOString(),
      });

      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'text',
        senderType: 'agent',
        text: 'still chatting',
        customDbClient: db,
      });

      expect(result.success).toBe(true);
      expect(fetch).toHaveBeenCalled();
    });

    it('lets a template through a closed window — that is what reopens it', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb({
        existingConversation: { id: 'conv-existing' },
        lastInboundAt: null,
      });

      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'template',
        senderType: 'agent',
        templateName: 'new_property_alert',
        text: 'rendered body',
        customDbClient: db,
      });

      expect(result.success).toBe(true);
      expect(fetch).toHaveBeenCalled();
    });

    it('leaves sandbox alone — /api/whatsapp/send swaps in its system template upstream', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb({
        existingConversation: { id: 'conv-existing' },
        lastInboundAt: null,
        integrationType: 'sandbox',
      });

      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'text',
        senderType: 'agent',
        text: 'sandbox reply',
        customDbClient: db,
      });

      // Sandbox credentials aren't configured in this harness, so the
      // send fails — but on the sandbox config, not the window.
      expect(isReengagementError(result.error)).toBe(false);
    });
  });

  describe('[CNV-018] a buyer who has not said what STOP meant', () => {
    const held = {
      [CONTACT_ID]: { id: CONTACT_ID, stop_asked_at: '2026-12-22T14:01:55Z' },
    };
    const send = async (allowDeadContact: boolean) => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      return sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'text',
        senderType: 'agent',
        text: 'a new listing you might like',
        allowDeadContact,
        customDbClient: makeDb({ contactRows: held }),
      });
    };

    it('gets no automated send', async () => {
      const result = await send(false);
      expect(result.success).toBe(false);
      expect(result.error).toContain('replied STOP');
      expect(fetch).not.toHaveBeenCalled();
    });

    it('can still be answered from the inbox', async () => {
      expect((await send(true)).error ?? '').not.toContain('replied STOP');
    });

    it('is held through a merged alias of the held contact', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: 'alias-1',
        kind: 'text',
        senderType: 'bot',
        text: 'a new listing you might like',
        customDbClient: makeDb({
          contactRows: {
            'alias-1': {
              id: 'alias-1',
              is_merged: true,
              merged_into_id: CONTACT_ID,
            },
            ...held,
          },
        }),
      });
      expect(result.error).toContain('replied STOP');
    });

    it('is not held by a leftover hold on a merged-away alias', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: 'alias-1',
        kind: 'text',
        senderType: 'bot',
        text: 'a new listing you might like',
        customDbClient: makeDb({
          contactRows: {
            'alias-1': {
              id: 'alias-1',
              is_merged: true,
              merged_into_id: CONTACT_ID,
              stop_asked_at: '2026-12-22T14:01:55Z',
            },
            [CONTACT_ID]: { id: CONTACT_ID },
          },
        }),
      });
      expect(result.error ?? '').not.toContain('replied STOP');
    });
  });

  describe('dead and archived contacts', () => {
    // Migration 228. Closing an enquiry used to write nothing but an
    // alerts opt-out, which only broadcast audiences honoured — every
    // other automated sender kept messaging the lead. The refusal lives
    // here because this is the one function all of them funnel through.
    it('refuses an automated send to a lead who closed their enquiry', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb({ isDead: true });

      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'template',
        senderType: 'agent',
        templateName: 'new_property_alert',
        text: 'rendered body',
        customDbClient: db,
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain('closed their enquiry');
      expect(fetch).not.toHaveBeenCalled();
    });

    it('refuses an automated send to an archived contact', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb({ isArchived: true });

      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'text',
        senderType: 'bot',
        text: 'a new listing you might like',
        customDbClient: db,
      });

      expect(result.success).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
    });

    it('refuses before opening a conversation, so no empty thread is left behind', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb({ isDead: true });

      await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'text',
        senderType: 'bot',
        text: 'hello',
        customDbClient: db,
      });

      expect(db._inserts.conversations).toHaveLength(0);
      expect(db._inserts.messages).toHaveLength(0);
    });

    it("lets an agent's inbox reply through with allowDeadContact", async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb({
        isDead: true,
        existingConversation: { id: 'conv-existing' },
      });

      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'text',
        senderType: 'agent',
        text: 'you called about the HSR plot — still interested?',
        allowDeadContact: true,
        customDbClient: db,
      });

      expect(result.success).toBe(true);
      expect(fetch).toHaveBeenCalled();
    });

    it('still refuses a dead contact when only the chain-only gate was waived', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb({ isDead: true });

      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'text',
        senderType: 'bot',
        text: 'a co-broker wants the location',
        allowChainOnly: true,
        customDbClient: db,
      });

      expect(result.success).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  describe('[CTM-021] do-not-contact contacts', () => {
    it('refuses an agent inbox reply even with allowDeadContact', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb({
        doNotContact: true,
        existingConversation: { id: 'conv-existing' },
      });

      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'text',
        senderType: 'agent',
        text: 'checking in on the plot',
        allowDeadContact: true,
        allowChainOnly: true,
        customDbClient: db,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(DO_NOT_CONTACT_BLOCKED_MESSAGE);
      expect(fetch).not.toHaveBeenCalled();
      expect(db._inserts.messages).toHaveLength(0);
    });

    it('refuses an automated template send', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb({ doNotContact: true });

      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'text',
        senderType: 'bot',
        text: 'your owner digest',
        customDbClient: db,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(DO_NOT_CONTACT_BLOCKED_MESSAGE);
      expect(fetch).not.toHaveBeenCalled();
    });

    it('takes the flag from a merged alias on a send addressed by phone', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb({
        phoneRows: [
          {
            id: 'alias-1',
            phone: '+919876543210',
            is_merged: true,
            merged_into_id: 'winner-1',
            do_not_contact: true,
          },
        ],
        contactRows: { 'winner-1': { id: 'winner-1' } },
      });

      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        toPhone: '+919876543210',
        kind: 'text',
        senderType: 'bot',
        text: 'hello',
        customDbClient: db,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe(DO_NOT_CONTACT_BLOCKED_MESSAGE);
      expect(fetch).not.toHaveBeenCalled();
    });

    it('takes the flag from a merged alias as well as the winner', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb({
        contactRows: {
          [CONTACT_ID]: {
            id: CONTACT_ID,
            do_not_contact: true,
            is_merged: true,
            merged_into_id: 'winner-1',
          },
          'winner-1': { id: 'winner-1' },
        },
      });

      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'text',
        senderType: 'bot',
        text: 'hello',
        customDbClient: db,
      });

      expect(result.success).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  describe('chain-only contacts', () => {
    it('refuses a send to a re-share intermediary', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb({ chainOnly: true });

      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'template',
        senderType: 'agent',
        templateName: 'new_property_alert',
        text: 'rendered body',
        customDbClient: db,
      });

      expect(result.success).toBe(false);
      expect(isChainOnlyBlockedError(result.error)).toBe(true);
      expect(fetch).not.toHaveBeenCalled();
    });

    it('refuses before opening a conversation, so no empty thread is left behind', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb({ chainOnly: true });

      await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'text',
        senderType: 'bot',
        text: 'hello',
        customDbClient: db,
      });

      expect(db._inserts.conversations).toHaveLength(0);
      expect(db._inserts.messages).toHaveLength(0);
    });

    it('lets the consent chain itself through with allowChainOnly', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb({
        chainOnly: true,
        existingConversation: { id: 'conv-existing' },
      });

      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'text',
        senderType: 'bot',
        text: 'a co-broker wants the location',
        allowChainOnly: true,
        customDbClient: db,
      });

      expect(result.success).toBe(true);
      expect(fetch).toHaveBeenCalled();
    });

    it('creates a chain-only contact for a seeker reached by phone', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb();

      await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        toPhone: '+919000000001',
        kind: 'text',
        senderType: 'bot',
        text: 'your location request was approved',
        createAsChainOnly: true,
        allowChainOnly: true,
        customDbClient: db,
      });

      expect(db._inserts.contacts?.[0]).toMatchObject({ chain_only: true });
    });

    it('creates an ordinary contact when the flag is absent', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb();

      await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        toPhone: '+919000000002',
        kind: 'text',
        senderType: 'bot',
        text: 'hello',
        customDbClient: db,
      });

      expect(db._inserts.contacts?.[0]).toMatchObject({ chain_only: false });
    });

    it('leaves ordinary contacts alone', async () => {
      const { sendWhatsAppMessageAndPersist } =
        await import('./meta-api-dispatcher');
      const db = makeDb();

      const result = await sendWhatsAppMessageAndPersist({
        accountId: ACCOUNT_ID,
        contactId: CONTACT_ID,
        kind: 'text',
        senderType: 'bot',
        text: 'hello',
        customDbClient: db,
      });

      expect(result.success).toBe(true);
    });
  });
});
