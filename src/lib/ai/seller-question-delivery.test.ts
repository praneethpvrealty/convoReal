import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  buttons: vi.fn(async () => ({ messageId: 'wamid.out' })),
  mutate: vi.fn(),
}));

vi.mock('@/lib/whatsapp/meta-api', async (original) => ({
  ...(await original<typeof import('@/lib/whatsapp/meta-api')>()),
  sendInteractiveButtons: mocks.buttons,
}));
vi.mock('@/lib/ai/draft-sessions', async (original) => ({
  ...(await original<typeof import('@/lib/ai/draft-sessions')>()),
  mutatePropertyDraft: mocks.mutate,
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const chain = {
      insert: async () => ({ error: null }),
      update: () => chain,
      eq: async () => ({ error: null }),
    };
    return { from: () => chain };
  },
}));

import { deliverPropertyDraftPreview } from './chatbot-engine';
import { recordSellerQuestion } from './seller-question-record';
import type { ParsedPropertyDraft } from './gemini';
import { photosAddedHeader } from './draft-photo-reading';

const details = {
  title: 'Villa for sale in HSR',
  type: 'Villa',
  location: 'HSR',
  price: 20000000,
  images: [],
};
const intake = {
  name: 'Ramesh',
  asked: null,
  name_asks: 0,
  size_asked: false,
};

async function deliver(draft: object, header = '📝 *Draft Listing Updated:*') {
  const asked = await recordSellerQuestion({
    id: 's-1',
    draft_data: draft as ParsedPropertyDraft,
  });
  await deliverPropertyDraftPreview(
    { draft_data: asked! },
    header,
    'pn-1',
    'token',
    '919800000001',
    'conv-1'
  );
  return (
    mocks.buttons.mock.calls as unknown as [
      { bodyText: string; buttons: { id: string }[] },
    ][]
  )[0][0];
}

describe('[INB-077] the seller sees one question, then the preview', () => {
  let stored: { draft_data: ParsedPropertyDraft; status: string } | null;
  beforeEach(() => {
    mocks.buttons.mockClear();
    mocks.mutate.mockReset();
    stored = null;
  });
  const keep = (draft: object) => {
    stored = {
      draft_data: draft as ParsedPropertyDraft,
      status: 'collecting',
    };
    mocks.mutate.mockImplementation(async (_db, _id, next) => {
      stored = { ...stored, ...(await next(stored)) };
      return { status: 'ok', row: stored, next: stored };
    });
  };

  it('asks for the one missing detail instead of showing a half-filled card', async () => {
    const draft = { ...details, seller_intake: intake };
    keep(draft);
    const sent = await deliver(draft);
    expect(sent.bodyText).toMatch(/^👍 Got it\.\n\nWhat is the size\?/);
    expect(sent.buttons.map((b) => b.id)).toEqual(['cancel_property']);
  });

  it('still counts the photos it took', async () => {
    const draft = { ...details, images: ['a', 'b'], seller_intake: intake };
    keep(draft);
    const sent = await deliver(
      draft,
      photosAddedHeader(draft as unknown as ParsedPropertyDraft)
    );
    expect(sent.bodyText).toContain('Total photos attached: *2*');
    expect(sent.bodyText).toContain('What is the size?');
  });

  it('shows the preview with Confirm once everything is answered', async () => {
    const draft = { ...details, area_sqft: 2400, seller_intake: intake };
    keep(draft);
    const sent = await deliver(draft);
    expect(sent.bodyText).toContain('All mandatory fields populated');
    expect(sent.buttons.map((b) => b.id)).toContain('confirm_property');
  });

  it('does not repeat the size question after the next photos', async () => {
    const draft = { ...details, seller_intake: intake };
    keep(draft);
    await deliver(draft);
    expect(stored?.draft_data.seller_intake?.size_asked).toBe(true);
    mocks.buttons.mockClear();
    const sent = await deliver(stored!.draft_data);
    expect(sent.bodyText).not.toContain('What is the size?');
    expect(sent.buttons.map((b) => b.id)).toContain('confirm_property');
  });

  it('gives nothing to send once the draft is gone, and fails when the question was not saved', async () => {
    const session = {
      id: 's-1',
      draft_data: {
        ...details,
        seller_intake: intake,
      } as unknown as ParsedPropertyDraft,
    };
    mocks.mutate.mockResolvedValue({ status: 'gone' });
    await expect(recordSellerQuestion(session)).resolves.toBeNull();
    mocks.mutate.mockResolvedValue({ status: 'conflict' });
    await expect(recordSellerQuestion(session)).rejects.toThrow('not saved');
  });

  it("keeps the staff's own draft card as it was", async () => {
    const sent = await deliver({ ...details, title: null });
    expect(sent.bodyText).toContain('Still missing');
  });
});
