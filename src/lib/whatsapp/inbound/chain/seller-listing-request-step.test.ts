import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  process: vi.fn(async () => true),
  findSession: vi.fn(),
  insertSession: vi.fn(),
  deleteSession: vi.fn(),
  limit: vi.fn(),
  intro: vi.fn(),
  activeRun: vi.fn(),
  atMenu: vi.fn(),
  endRuns: vi.fn(),
  agentReply: vi.fn(),
  send: vi.fn(),
}));

vi.mock('@/lib/ai/chatbot-engine', () => ({
  processExternalListingMessage: mocks.process,
}));
vi.mock('@/lib/ai/draft-sessions', async (original) => ({
  ...(await original<typeof import('@/lib/ai/draft-sessions')>()),
  findPropertyDraftSession: mocks.findSession,
  insertPropertyDraftSession: mocks.insertSession,
  deletePropertyDraftSession: mocks.deleteSession,
}));
vi.mock('@/lib/billing/gates', () => ({
  checkAccountPropertyLimit: mocks.limit,
}));
vi.mock('@/lib/flows/seller-intake-entry', () => ({
  findSellerIntakeIntro: mocks.intro,
  hasActiveFlowRun: mocks.activeRun,
  isAtSellerMenu: mocks.atMenu,
  endFlowRunsForSellerIntake: mocks.endRuns,
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({}) }));
vi.mock('@/lib/whatsapp/agent-takeover', () => ({
  hasRecentAgentReply: mocks.agentReply,
}));
vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: mocks.send,
}));

import type { InboundChainContext } from './context';
import { sellerListingRequest } from './steps/seller-listing-request';

function ctx(
  text: string,
  overrides: Partial<InboundChainContext> = {}
): InboundChainContext {
  return {
    accountId: 'acc-1',
    accessToken: 'token',
    message: { id: 'wamid.1', type: 'text', text: { body: text } },
    phoneNumberId: 'pn-1',
    senderPhone: '919800000001',
    contentText: text,
    ownerCheck: { isOwner: false },
    contactRecord: { id: 'c-1', name: '~r', classification: 'Others' },
    conversation: { id: 'conv-1' },
    enquiryIsDeliberate: false,
    isControlReply: false,
    isPropertyOwnerSender: false,
    isTextMessage: true,
    ...overrides,
  } as unknown as InboundChainContext;
}

function untouched() {
  expect(mocks.send).not.toHaveBeenCalled();
  expect(mocks.insertSession).not.toHaveBeenCalled();
}

describe('[INB-076] a seller who says so goes straight to the listing intake', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findSession.mockResolvedValue({ data: null, error: null });
    mocks.insertSession.mockResolvedValue({
      data: [{ id: 's-new' }],
      error: null,
    });
    mocks.send.mockResolvedValue({});
    mocks.limit.mockResolvedValue({ limitReached: false });
    mocks.intro.mockResolvedValue({ available: true, text: 'Send details' });
    mocks.activeRun.mockResolvedValue(false);
    mocks.agentReply.mockResolvedValue(false);
  });

  it('sends the intake message, asks the name and opens the draft', async () => {
    await expect(
      sellerListingRequest(ctx('Hi, I want to sell my property'))
    ).resolves.toBe('handled');
    expect(mocks.endRuns).toHaveBeenCalledWith({}, 'acc-1', 'c-1');
    expect(mocks.send.mock.calls[0][0].text).toMatch(
      /^Send details[\s\S]*may I have your name\?/
    );
    expect(mocks.insertSession.mock.calls[0][1]).toMatchObject({
      account_id: 'acc-1',
      contact_id: 'c-1',
      session_mode: 'external',
      draft_data: { seller_intake: { name: null } },
    });
    expect(mocks.process).not.toHaveBeenCalled();
  });

  it('reads the details that came with the first message', async () => {
    const text = 'I want to sell my 30x40 plot in HSR for 1.5 cr';
    await sellerListingRequest(ctx(text));
    expect(mocks.send.mock.calls[0][0].text).toBe('Send details');
    expect(mocks.process).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'wamid.1' }),
      text,
      expect.objectContaining({ id: 'c-1' }),
      { id: 'conv-1' },
      'acc-1',
      'token',
      'pn-1'
    );
  });

  it('starts over from a draft left idle', async () => {
    mocks.findSession.mockResolvedValue({
      data: { id: 's-1', updated_at: '2026-08-14T00:00:00Z' },
      error: null,
    });
    await sellerListingRequest(ctx('List my property'));
    expect(mocks.deleteSession).toHaveBeenCalledWith({}, 's-1');
    expect(mocks.insertSession).toHaveBeenCalled();
  });

  it('reopens the intake from an old List My Property button', async () => {
    const tap = {
      message: { id: 'wamid.2', type: 'interactive' },
      isTextMessage: false,
    } as unknown as Partial<InboundChainContext>;
    await expect(
      sellerListingRequest(ctx('List My Property', tap))
    ).resolves.toBe('handled');
    vi.clearAllMocks();
    mocks.activeRun.mockResolvedValue(true);
    await expect(
      sellerListingRequest(ctx('List My Property', tap))
    ).resolves.toBe('continue');
    untouched();
  });

  it('takes details typed straight at the menu that offers listing, and only there', async () => {
    const advert = 'Plot for sale, 30x40, HSR, 1.5 cr';
    mocks.atMenu.mockResolvedValue(false);
    await expect(sellerListingRequest(ctx(advert))).resolves.toBe('continue');
    untouched();
    mocks.atMenu.mockResolvedValue(true);
    await expect(sellerListingRequest(ctx(advert))).resolves.toBe('handled');
    expect(mocks.process).toHaveBeenCalled();
  });

  it('tells the seller the team will follow up when the plan is full', async () => {
    mocks.limit.mockResolvedValue({ limitReached: true });
    await expect(
      sellerListingRequest(ctx('I want to sell my land'))
    ).resolves.toBe('handled');
    expect(mocks.send.mock.calls[0][0].text).toContain('our team will');
    expect(mocks.insertSession).not.toHaveBeenCalled();
  });

  it('leaves no open draft behind when the intake message is refused', async () => {
    mocks.send.mockRejectedValue(new Error('refused'));
    await expect(
      sellerListingRequest(ctx('I want to sell my property'))
    ).rejects.toThrow('refused');
    expect(mocks.deleteSession).toHaveBeenCalledWith({}, 's-new');
  });

  it.each([
    [
      'the workspace has no active flow that takes listings',
      () => mocks.intro.mockResolvedValue({ available: false }),
      {},
    ],
    [
      'an agent is already talking to them',
      () => mocks.agentReply.mockResolvedValue(true),
      {},
    ],
    [
      'a draft is already open',
      () =>
        mocks.findSession.mockResolvedValue({
          data: { id: 's-1', updated_at: new Date().toISOString() },
          error: null,
        }),
      {},
    ],
    [
      'the sender is the account owner',
      () => undefined,
      { ownerCheck: { isOwner: true } },
    ],
    [
      'an owner speaks of the listing we already hold',
      () => undefined,
      { isPropertyOwnerSender: true },
    ],
    [
      'the message is about one of our listings',
      () => undefined,
      { enquiryIsDeliberate: true },
    ],
  ])('steps aside when %s', async (_label, arrange, overrides) => {
    arrange();
    await expect(
      sellerListingRequest(
        ctx(
          'I want to sell my land',
          overrides as unknown as Partial<InboundChainContext>
        )
      )
    ).resolves.toBe('continue');
    untouched();
  });

  it('leaves a buyer to the rest of the chain', async () => {
    await expect(
      sellerListingRequest(ctx('Do you have plots for sale?'))
    ).resolves.toBe('continue');
    expect(mocks.intro).not.toHaveBeenCalled();
    untouched();
  });
});
