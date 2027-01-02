import { beforeEach, describe, expect, it, vi } from 'vitest';

const NOW = Date.parse('2026-12-09T13:00:00.000Z');

const mocks = vi.hoisted(() => ({
  listStale: vi.fn(),
  claim: vi.fn(),
  drop: vi.fn(),
  defer: vi.fn(),
  recordDue: vi.fn(),
  findSession: vi.fn(),
  leaseLive: vi.fn(),
  photosUploading: vi.fn(),
  deliver: vi.fn(),
  recordQuestion: vi.fn(),
  configRow: { access_token: 'enc-token' } as { access_token: string } | null,
  contactRow: { phone: '919900000000' } as { phone: string } | null,
  lookupError: null as { message: string } | null,
  sandbox: { enabled: false, phone_number_id: null, access_token: null } as {
    enabled: boolean;
    phone_number_id: string | null;
    access_token: string | null;
  },
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      const chain = {
        select: () => chain,
        eq: (col: string, val: unknown) => {
          filters[col] = val;
          return chain;
        },
        maybeSingle: async () => ({
          data:
            table === 'whatsapp_config'
              ? mocks.configRow
              : table === 'contacts'
                ? mocks.contactRow
                : null,
          error: table === 'contacts' ? mocks.lookupError : null,
          filters,
        }),
      };
      return chain;
    },
  }),
}));
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (v: string) => `plain:${v}`,
}));
vi.mock('@/lib/system-settings', () => ({
  getSandboxSystemConfig: async () => mocks.sandbox,
}));
vi.mock('@/lib/ai/qualification-lease', () => ({
  isConversationLeaseLive: mocks.leaseLive,
}));
vi.mock('@/lib/ai/draft-photo-markers', () => ({
  countDraftPhotosUploading: mocks.photosUploading,
}));
vi.mock('@/lib/ai/chatbot-engine', () => ({
  deliverPropertyDraftPreview: mocks.deliver,
}));
vi.mock('@/lib/ai/seller-question-record', () => ({
  recordSellerQuestion: mocks.recordQuestion,
}));
vi.mock('@/lib/ai/draft-sessions', async (orig) => ({
  ...(await orig<typeof import('@/lib/ai/draft-sessions')>()),
  findPropertyDraftSessionById: mocks.findSession,
}));
vi.mock('@/lib/ai/draft-preview-dues', async (orig) => ({
  ...(await orig<typeof import('@/lib/ai/draft-preview-dues')>()),
  listStaleDraftPreviewDues: mocks.listStale,
  claimDraftPreviewDue: mocks.claim,
  dropDraftPreviewDue: mocks.drop,
  deferDraftPreviewDue: mocks.defer,
  recordDraftPreviewDue: mocks.recordDue,
}));

import { sendOverdueDraftPreviews } from './draft-preview-recovery';
import { decideOverdueDraftPreview } from './draft-preview-dues';

const due = {
  id: 'due-1',
  account_id: 'acc-1',
  session_id: 'sess-1',
  conversation_id: 'conv-1',
  phone_number_id: 'pn-1',
  header: '📸 *Photos added successfully!*',
  saved_at: '2026-12-09T12:49:50.000Z',
  heartbeat_at: '2026-12-09T12:50:00.000Z',
  created_at: null,
  updated_at: null,
};

function session(updatedAt: string, accountId = 'acc-1') {
  return {
    id: 'sess-1',
    account_id: accountId,
    contact_id: 'contact-1',
    updated_at: updatedAt,
    draft_data: { images: [] },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.configRow = { access_token: 'enc-token' };
  mocks.contactRow = { phone: '919900000000' };
  mocks.lookupError = null;
  mocks.sandbox = { enabled: false, phone_number_id: null, access_token: null };
  mocks.listStale.mockResolvedValue([due]);
  mocks.claim.mockResolvedValue(true);
  mocks.leaseLive.mockResolvedValue(false);
  mocks.photosUploading.mockResolvedValue(0);
  mocks.deliver.mockResolvedValue(undefined);
  mocks.recordQuestion.mockImplementation(async (row) => row.draft_data);
  mocks.defer.mockResolvedValue(undefined);
});

describe('[INB-058] overdue draft cards are sent after a worker restart', () => {
  it('sends the saved draft once nobody is waiting on it and the chat is quiet', async () => {
    const row = session('2026-12-09T12:49:50.000Z');
    mocks.findSession.mockResolvedValue({ data: row, error: null });

    const summary = await sendOverdueDraftPreviews(NOW);

    expect(summary).toMatchObject({ due: 1, sent: 1, failed: 0 });
    expect(mocks.claim).toHaveBeenCalledWith(expect.anything(), due);
    expect(mocks.deliver).toHaveBeenCalledWith(
      row,
      due.header,
      'pn-1',
      'plain:enc-token',
      '919900000000',
      'conv-1'
    );
  });

  it('[INB-077] keeps the card due when the question could not be recorded', async () => {
    mocks.findSession.mockResolvedValue({
      data: session('2026-12-09T12:49:50.000Z'),
      error: null,
    });
    mocks.recordQuestion.mockRejectedValue(new Error('conflict'));
    const summary = await sendOverdueDraftPreviews(NOW);
    expect(summary.failed).toBe(1);
    expect(mocks.deliver).not.toHaveBeenCalled();
    expect(mocks.recordDue).toHaveBeenCalledWith(expect.anything(), {
      sessionId: due.session_id,
      accountId: due.account_id,
      conversationId: due.conversation_id,
      phoneNumberId: due.phone_number_id,
      header: due.header,
      savedAt: due.saved_at,
    });
  });

  it('[INB-077] counts no question for a card another sender has taken', async () => {
    mocks.findSession.mockResolvedValue({
      data: session('2026-12-09T12:49:50.000Z'),
      error: null,
    });
    mocks.claim.mockResolvedValue(false);
    const summary = await sendOverdueDraftPreviews(NOW);
    expect(summary.waiting).toBe(1);
    expect(mocks.recordQuestion).not.toHaveBeenCalled();
  });

  it('waits while the conversation is still being processed', async () => {
    mocks.findSession.mockResolvedValue({
      data: session('2026-12-09T12:49:50.000Z'),
      error: null,
    });
    mocks.leaseLive.mockResolvedValue(true);
    mocks.listStale.mockResolvedValue([
      { ...due, saved_at: '2026-12-09T12:58:00.000Z' },
    ]);

    const summary = await sendOverdueDraftPreviews(NOW);

    expect(summary.waiting).toBe(1);
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.deliver).not.toHaveBeenCalled();
  });

  it('[INB-059] waits while a photo for the draft is still uploading', async () => {
    mocks.findSession.mockResolvedValue({
      data: session('2026-12-09T12:49:50.000Z'),
      error: null,
    });
    mocks.photosUploading.mockResolvedValue(2);
    mocks.listStale.mockResolvedValue([
      { ...due, saved_at: '2026-12-09T12:58:00.000Z' },
    ]);

    const summary = await sendOverdueDraftPreviews(NOW);

    expect(summary.waiting).toBe(1);
    expect(mocks.photosUploading).toHaveBeenCalledWith(
      expect.anything(),
      due.session_id,
      due.account_id,
      NOW
    );
    expect(mocks.deliver).not.toHaveBeenCalled();
  });

  it('treats a failed busy check as quiet and still sends the card', async () => {
    mocks.findSession.mockResolvedValue({
      data: session('2026-12-09T12:49:50.000Z'),
      error: null,
    });
    mocks.leaseLive.mockRejectedValue(new Error('lease read failed'));

    const summary = await sendOverdueDraftPreviews(NOW);

    expect(summary.sent).toBe(1);
    expect(mocks.deliver).toHaveBeenCalledTimes(1);
  });

  it('stops waiting on a live lease after the ten-minute cap', () => {
    const row = session('2026-12-09T12:49:50.000Z');
    const args = {
      session: row,
      dueAccountId: 'acc-1',
      leaseLive: true,
      expired: false,
      now: NOW,
    };
    expect(
      decideOverdueDraftPreview({
        ...args,
        savedAt: '2026-12-09T12:55:00.000Z',
      })
    ).toBe('wait');
    expect(
      decideOverdueDraftPreview({
        ...args,
        savedAt: '2026-12-09T12:49:50.000Z',
      })
    ).toBe('send');
  });

  it('counts a drop that failed as failed and defers it', async () => {
    mocks.findSession.mockResolvedValue({ data: null, error: null });
    mocks.drop.mockRejectedValueOnce(new Error('delete failed'));

    const summary = await sendOverdueDraftPreviews(NOW);

    expect(summary).toMatchObject({ dropped: 0, failed: 1 });
    expect(mocks.defer).toHaveBeenCalledTimes(1);
  });

  it('waits while the draft was written in the last minute', async () => {
    mocks.findSession.mockResolvedValue({
      data: session('2026-12-09T12:59:30.000Z'),
      error: null,
    });

    const summary = await sendOverdueDraftPreviews(NOW);

    expect(summary.waiting).toBe(1);
    expect(mocks.deliver).not.toHaveBeenCalled();
  });

  it('drops the card for a draft confirmed, cancelled or expired', async () => {
    mocks.findSession.mockResolvedValueOnce({ data: null, error: null });
    mocks.findSession.mockResolvedValueOnce({
      data: session('2026-12-09T11:00:00.000Z'),
      error: null,
    });
    mocks.listStale.mockResolvedValue([due, { ...due, id: 'due-2' }]);

    const summary = await sendOverdueDraftPreviews(NOW);

    expect(summary.dropped).toBe(2);
    expect(mocks.drop).toHaveBeenCalledTimes(2);
    expect(mocks.deliver).not.toHaveBeenCalled();
  });

  it('sends nothing when another worker claimed the card first', async () => {
    mocks.findSession.mockResolvedValue({
      data: session('2026-12-09T12:49:50.000Z'),
      error: null,
    });
    mocks.claim.mockResolvedValue(false);

    const summary = await sendOverdueDraftPreviews(NOW);

    expect(summary.sent).toBe(0);
    expect(mocks.deliver).not.toHaveBeenCalled();
  });

  it('uses the sandbox credentials for a sandbox number', async () => {
    mocks.configRow = null;
    mocks.sandbox = {
      enabled: true,
      phone_number_id: 'pn-1',
      access_token: 'enc-sandbox',
    };
    mocks.findSession.mockResolvedValue({
      data: session('2026-12-09T12:49:50.000Z'),
      error: null,
    });

    await sendOverdueDraftPreviews(NOW);

    expect(mocks.deliver).toHaveBeenCalledWith(
      expect.anything(),
      due.header,
      'pn-1',
      'plain:enc-sandbox',
      '919900000000',
      'conv-1'
    );
  });

  it('drops the card rather than send from a disabled sandbox', async () => {
    mocks.configRow = null;
    mocks.sandbox = {
      enabled: false,
      phone_number_id: 'pn-1',
      access_token: 'enc-sandbox',
    };
    mocks.findSession.mockResolvedValue({
      data: session('2026-12-09T12:49:50.000Z'),
      error: null,
    });

    const summary = await sendOverdueDraftPreviews(NOW);

    expect(summary.dropped).toBe(1);
    expect(mocks.deliver).not.toHaveBeenCalled();
  });

  it('counts a failed send without stopping the sweep', async () => {
    mocks.findSession.mockResolvedValue({
      data: session('2026-12-09T12:49:50.000Z'),
      error: null,
    });
    mocks.deliver.mockRejectedValueOnce(new Error('meta down'));
    mocks.listStale.mockResolvedValue([due, { ...due, id: 'due-2' }]);

    const summary = await sendOverdueDraftPreviews(NOW);

    expect(summary).toMatchObject({ failed: 1, sent: 1 });
  });

  it('keeps the card due when a delivery lookup fails', async () => {
    mocks.findSession.mockResolvedValue({
      data: session('2026-12-09T12:49:50.000Z'),
      error: null,
    });
    mocks.lookupError = { message: 'lookup timed out' };

    const summary = await sendOverdueDraftPreviews(NOW);

    expect(summary.failed).toBe(1);
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.drop).not.toHaveBeenCalled();
    expect(mocks.deliver).not.toHaveBeenCalled();
  });

  it('drops the card when the contact or sender no longer exists', async () => {
    mocks.findSession.mockResolvedValue({
      data: session('2026-12-09T12:49:50.000Z'),
      error: null,
    });
    mocks.contactRow = null;

    const summary = await sendOverdueDraftPreviews(NOW);

    expect(summary.dropped).toBe(1);
    expect(mocks.drop).toHaveBeenCalledTimes(1);
    expect(mocks.claim).not.toHaveBeenCalled();
  });

  it('reads the draft scoped to the record account', async () => {
    mocks.findSession.mockResolvedValue({
      data: session('2026-12-09T12:49:50.000Z'),
      error: null,
    });

    await sendOverdueDraftPreviews(NOW);

    expect(mocks.findSession).toHaveBeenCalledWith(
      expect.anything(),
      'sess-1',
      'acc-1'
    );
  });

  it('moves a waiting or failed card to the back of the queue', async () => {
    mocks.findSession
      .mockResolvedValueOnce({
        data: session('2026-12-09T12:59:30.000Z'),
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: { message: 'timeout' } });
    mocks.listStale.mockResolvedValue([due, { ...due, id: 'due-2' }]);

    const summary = await sendOverdueDraftPreviews(NOW);

    expect(summary).toMatchObject({ waiting: 1, failed: 1 });
    expect(mocks.defer).toHaveBeenCalledTimes(2);
  });

  it('does not defer a card it sent or dropped', async () => {
    mocks.findSession.mockResolvedValue({
      data: session('2026-12-09T12:49:50.000Z'),
      error: null,
    });

    await sendOverdueDraftPreviews(NOW);

    expect(mocks.defer).not.toHaveBeenCalled();
  });

  it('never sends for a draft of another account', () => {
    expect(
      decideOverdueDraftPreview({
        session: session('2026-12-09T12:49:50.000Z', 'acc-2'),
        dueAccountId: 'acc-1',
        savedAt: '2026-12-09T12:49:50.000Z',
        leaseLive: false,
        expired: false,
        now: NOW,
      })
    ).toBe('drop');
  });
});
