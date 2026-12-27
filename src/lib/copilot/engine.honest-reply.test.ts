import { beforeEach, describe, expect, it, vi } from 'vitest';

const { embedText, generateJson } = vi.hoisted(() => ({
  embedText: vi.fn(),
  generateJson: vi.fn(),
}));

vi.mock('@/lib/ai/gemini', () => ({ embedText, generateJson }));

import { answerQuestion } from './engine';
import { NOTHING_DONE_REPLY } from './honest-reply';

beforeEach(() => {
  embedText.mockReset();
  generateJson.mockReset();
  embedText.mockResolvedValue(null);
});

describe('the Helper’s written answer', () => {
  it('[CPL-035] replaces a reply that claims a share was sent with the plain truth', async () => {
    generateJson.mockResolvedValue(
      JSON.stringify({
        reply:
          'I have shared the #289, 3115 sqft South East Corner Site in Vijaya Bank Layout with Chetan Kumar via WhatsApp. You can view your ongoing conversations in the Inbox.',
        tourId: null,
        navigateTo: '/inbox',
        unsupported: null,
      })
    );
    const answer = await answerQuestion({
      audience: 'agent',
      message: 'Tell Kumar about that one',
      pathname: '/inventory',
      history: [],
      accountId: 'account-1',
      platform: 'web',
    });
    expect(generateJson).toHaveBeenCalledTimes(1);
    expect(answer.reply).toBe(NOTHING_DONE_REPLY);
    expect(answer.cacheId).toBeUndefined();
  });

  it('[CPL-035] passes ordinary guidance through unchanged', async () => {
    generateJson.mockResolvedValue(
      JSON.stringify({
        reply:
          'Open Inventory, press Share on the listing and pick the contact.',
        tourId: null,
        navigateTo: null,
        unsupported: null,
      })
    );
    const answer = await answerQuestion({
      audience: 'agent',
      message: 'Tell Kumar about that one',
      pathname: '/inventory',
      history: [],
      accountId: 'account-1',
      platform: 'web',
    });
    expect(answer.reply).toBe(
      'Open Inventory, press Share on the listing and pick the contact.'
    );
  });
});
