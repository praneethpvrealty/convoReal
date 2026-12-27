import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getCurrentAccount, checkRateLimit, synthesizeSpeech } = vi.hoisted(
  () => ({
    getCurrentAccount: vi.fn(),
    checkRateLimit: vi.fn(),
    synthesizeSpeech: vi.fn(),
  })
);

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount,
  toErrorResponse: () => Response.json({ error: 'no' }, { status: 401 }),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit,
  rateLimitResponse: () => Response.json({ error: 'slow' }, { status: 429 }),
  RATE_LIMITS: { copilotLive: {}, copilotLiveDaily: {} },
}));
vi.mock('@/lib/ai/gemini-keys', () => ({ hasGeminiKey: async () => true }));
vi.mock('@/lib/copilot/live/speech', () => ({
  SPEECH_MAX_CHARS: 400,
  synthesizeSpeech,
}));

import { POST } from './route';

const post = (body: unknown) =>
  POST(
    new Request('http://test/api/copilot/speak', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );

beforeEach(() => {
  vi.clearAllMocks();
  getCurrentAccount.mockResolvedValue({
    userId: 'u',
    accountId: 'a',
    activeUiLanguage: 'hi',
  });
  checkRateLimit.mockResolvedValue({ success: true });
  synthesizeSpeech.mockResolvedValue(Buffer.from('RIFF'));
});

describe('POST /api/copilot/speak', () => {
  it('[CPL-028] speaks bounded text in the reading language of the member', async () => {
    const response = await post({ text: 'a'.repeat(900) });
    expect(response.headers.get('content-type')).toBe('audio/wav');
    expect(synthesizeSpeech.mock.calls[0][0]).toHaveLength(400);
    expect(synthesizeSpeech.mock.calls[0][1]).toBe('hi');
  });

  it('[CPL-028] refuses signed-out, empty and too frequent requests', async () => {
    expect((await post({ text: ' ' })).status).toBe(400);
    checkRateLimit.mockResolvedValue({ success: false });
    expect((await post({ text: 'hi' })).status).toBe(429);
    getCurrentAccount.mockRejectedValue(new Error('signed out'));
    expect((await post({ text: 'hi' })).status).toBe(401);
    expect(synthesizeSpeech).not.toHaveBeenCalled();
  });

  it('[CPL-028] answers quietly when the voice is unavailable', async () => {
    synthesizeSpeech.mockRejectedValue(new Error('down'));
    expect((await post({ text: 'hi' })).status).toBe(503);
  });
});
