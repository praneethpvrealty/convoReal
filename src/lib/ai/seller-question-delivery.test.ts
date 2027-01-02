import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  buttons: vi.fn(async () => ({ messageId: 'wamid.out' })),
}));

vi.mock('@/lib/whatsapp/meta-api', async (original) => ({
  ...(await original<typeof import('@/lib/whatsapp/meta-api')>()),
  sendInteractiveButtons: mocks.buttons,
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
import type { ParsedPropertyDraft } from './gemini';
import { photosAddedHeader } from './draft-photo-reading';

const details = {
  title: 'Villa for sale in HSR',
  type: 'Villa',
  location: 'HSR',
  price: 20000000,
  images: [],
};
const intake = { name: 'Ramesh', name_asks: 0, size_skipped: false };

async function deliver(draft: object, header = '📝 *Draft Listing Updated:*') {
  await deliverPropertyDraftPreview(
    { draft_data: draft as ParsedPropertyDraft },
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
  beforeEach(() => mocks.buttons.mockClear());

  it('asks for the one missing detail instead of showing a half-filled card', async () => {
    const sent = await deliver({ ...details, seller_intake: intake });
    expect(sent.bodyText).toMatch(/^👍 Got it\.\n\nWhat is the size\?/);
    expect(sent.buttons.map((b) => b.id)).toEqual(['cancel_property']);
  });

  it('still counts the photos it took', async () => {
    const draft = { ...details, images: ['a', 'b'], seller_intake: intake };
    const sent = await deliver(
      draft,
      photosAddedHeader(draft as unknown as ParsedPropertyDraft)
    );
    expect(sent.bodyText).toContain('Total photos attached: *2*');
    expect(sent.bodyText).toContain('What is the size?');
  });

  it('shows the preview with Confirm once everything is answered', async () => {
    const sent = await deliver({
      ...details,
      area_sqft: 2400,
      seller_intake: intake,
    });
    expect(sent.bodyText).toContain('All mandatory fields populated');
    expect(sent.buttons.map((b) => b.id)).toContain('confirm_property');
  });

  it("keeps the staff's own draft card as it was", async () => {
    const sent = await deliver({ ...details, title: null });
    expect(sent.bodyText).toContain('Still missing');
  });
});
