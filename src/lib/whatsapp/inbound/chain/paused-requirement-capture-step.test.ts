import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/contacts/requirement-capture', () => ({
  captureStatedRequirement: vi.fn(async () => 'stated'),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: vi.fn(() => ({ admin: true })),
}));

import { captureStatedRequirement } from '@/lib/contacts/requirement-capture';
import type { InboundChainContext } from './context';
import { STEPS_WHILE_BOT_PAUSED } from './steps';
import { pausedRequirementCapture } from './steps/paused-requirement-capture';

const TEXT =
  'I am looking for only property with rental income. \nCommercial and semi commercial.';

function ctx(
  overrides: Partial<InboundChainContext> & {
    classification?: string | null;
    owner?: Record<string, unknown>;
  } = {}
): InboundChainContext {
  const { classification = 'Buyer', owner = {}, ...rest } = overrides;
  return {
    accountId: 'acc-1',
    contentText: TEXT,
    buyerRequirementMessage: true,
    botPaused: true,
    contactRecord: { id: 'c-1', classification, ...owner },
    ...rest,
  } as unknown as InboundChainContext;
}

describe('[INB-063] a requirement stated while the bot is paused is saved silently', () => {
  beforeEach(() => vi.mocked(captureStatedRequirement).mockClear());

  it('runs while the bot is paused', () => {
    expect(STEPS_WHILE_BOT_PAUSED.has('pausedRequirementCapture')).toBe(true);
  });

  it('appends the stated requirement to the brief and lets the chain go on', async () => {
    await expect(pausedRequirementCapture(ctx())).resolves.toBe('continue');
    expect(captureStatedRequirement).toHaveBeenCalledWith(
      { admin: true },
      'acc-1',
      'c-1',
      TEXT
    );
  });

  it.each([
    ['the bot is not paused', { botPaused: false }],
    ['the message states no requirement', { buyerRequirementMessage: false }],
    ['the sender is an owner', { classification: 'Owner' }],
    ['the sender is an agent', { classification: 'Agent' }],
    ['the sender is a developer', { classification: 'Developer' }],
    [
      'the sender was sent the owner digest',
      { classification: null, owner: { owner_digest_consent: 'granted' } },
    ],
    [
      'the sender was asked for owner digest consent',
      {
        classification: 'Others',
        owner: { owner_digest_consent_requested_at: '2026-12-01T00:00:00Z' },
      },
    ],
  ])('saves nothing when %s', async (_label, overrides) => {
    await expect(pausedRequirementCapture(ctx(overrides))).resolves.toBe(
      'continue'
    );
    expect(captureStatedRequirement).not.toHaveBeenCalled();
  });

  it('saves for a contact who is both owner and buyer', async () => {
    await pausedRequirementCapture(ctx({ classification: 'Owner & Buyer' }));
    expect(captureStatedRequirement).toHaveBeenCalledTimes(1);
  });

  it('saves for a contact with no classification yet', async () => {
    await pausedRequirementCapture(ctx({ classification: null }));
    expect(captureStatedRequirement).toHaveBeenCalledTimes(1);
  });
});
