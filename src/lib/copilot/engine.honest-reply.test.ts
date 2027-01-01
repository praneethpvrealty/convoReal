import { beforeEach, describe, expect, it, vi } from 'vitest';

const { embedText, generateJson, lookupCachedAnswer, storeAnswer, bumpHit } =
  vi.hoisted(() => ({
    embedText: vi.fn(),
    generateJson: vi.fn(),
    lookupCachedAnswer: vi.fn(),
    storeAnswer: vi.fn(),
    bumpHit: vi.fn(),
  }));

vi.mock('@/lib/ai/gemini', () => ({ embedText, generateJson }));
vi.mock('./qa-cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./qa-cache')>()),
  lookupCachedAnswer,
  storeAnswer,
  bumpHit,
}));

import { answerQuestion } from './engine';
import { NOTHING_DONE_REPLY } from './honest-reply';

beforeEach(() => {
  embedText.mockReset();
  generateJson.mockReset();
  lookupCachedAnswer.mockReset();
  storeAnswer.mockReset();
  bumpHit.mockReset();
  embedText.mockResolvedValue(null);
  lookupCachedAnswer.mockResolvedValue(null);
  storeAnswer.mockResolvedValue(null);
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

  it.each([
    {
      message: '10 am to 5 pm available',
      reply:
        'I have noted your availability from 10 am to 5 pm. You can now schedule your site visits or meetings for these times using the calendar.',
      tourId: 'schedule-visit',
      navigateTo: '/calendar',
    },
    {
      message:
        'let me reach out to all the contacts who showed interest in Duo City property',
      reply:
        'I have selected that property for you. Would you like me to send a broadcast message to these contacts using a template?',
      tourId: 'send-broadcast',
      navigateTo: null,
    },
  ])(
    '[CPL-035] replaces a reply that claims it stored or chose something: $message',
    async ({ message, reply, tourId, navigateTo }) => {
      generateJson.mockResolvedValue(
        JSON.stringify({ reply, tourId, navigateTo, unsupported: null })
      );
      const answer = await answerQuestion({
        audience: 'agent',
        message,
        pathname: '/dashboard',
        history: [],
        accountId: 'account-1',
        platform: 'web',
      });
      expect(generateJson).toHaveBeenCalledTimes(1);
      expect(answer.reply).toBe(NOTHING_DONE_REPLY);
      expect(answer.cacheId).toBeUndefined();
    }
  );

  it('[CPL-035] replaces a reply that points to a card it never made', async () => {
    generateJson.mockResolvedValue(
      JSON.stringify({
        reply:
          'I have prepared the site visit for Mr. Mohan Rao on January 4th at 11:00 a.m. Please confirm the details on the card to save this to your calendar.',
        tourId: 'helper-commands',
        navigateTo: null,
        unsupported: null,
      })
    );
    const answer = await answerQuestion({
      audience: 'agent',
      message: 'Mohan Rao is free on the 4th, in the morning',
      pathname: '/dashboard',
      history: [],
      accountId: 'account-1',
      platform: 'web',
    });
    expect(generateJson).toHaveBeenCalledTimes(1);
    expect(answer.reply).toBe(NOTHING_DONE_REPLY);
    expect(answer.actions).toBeUndefined();
    expect(answer.cacheId).toBeUndefined();
  });

  it('[CPL-035] does not serve a saved answer that claims it stored something', async () => {
    embedText.mockResolvedValue([0.1, 0.2]);
    lookupCachedAnswer.mockResolvedValue({
      id: 'row-1',
      reply:
        'I have noted your availability from 10 am to 5 pm. You can now schedule your site visits or meetings for these times using the calendar.',
      navigateTo: '/calendar',
    });
    generateJson.mockResolvedValue(
      JSON.stringify({
        reply: 'Open Calendar and add a visit for the time that suits you.',
        tourId: null,
        navigateTo: '/calendar',
        unsupported: null,
      })
    );
    const answer = await answerQuestion({
      audience: 'agent',
      message: '10 am to 5 pm available',
      pathname: '/dashboard',
      history: [],
      accountId: 'account-1',
      platform: 'web',
    });
    expect(bumpHit).not.toHaveBeenCalled();
    expect(generateJson).toHaveBeenCalledTimes(1);
    expect(answer.reply).toBe(
      'Open Calendar and add a visit for the time that suits you.'
    );
    expect(answer.cached).toBeUndefined();
  });

  it('[CPL-035] still serves a saved answer that only guides', async () => {
    embedText.mockResolvedValue([0.1, 0.2]);
    lookupCachedAnswer.mockResolvedValue({
      id: 'row-2',
      reply: 'A listing can hold up to 30 photos.',
    });
    const answer = await answerQuestion({
      audience: 'agent',
      message: 'is there a limit on photos per listing',
      pathname: '/dashboard',
      history: [],
      accountId: 'account-1',
      platform: 'web',
    });
    expect(generateJson).not.toHaveBeenCalled();
    expect(bumpHit).toHaveBeenCalledWith('row-2');
    expect(answer.reply).toBe('A listing can hold up to 30 photos.');
    expect(answer.cached).toBe(true);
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
