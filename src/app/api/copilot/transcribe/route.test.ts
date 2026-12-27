import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  checkRateLimit,
  getCurrentAccount,
  transcribeCopilotVoice,
  logCopilotVoice,
  loadVoiceVocabulary,
} = vi.hoisted(() => ({
  loadVoiceVocabulary: vi.fn(),
  checkRateLimit: vi.fn(),
  getCurrentAccount: vi.fn(),
  transcribeCopilotVoice: vi.fn(),
  logCopilotVoice: vi.fn(),
}));

vi.mock('@/lib/copilot/voice-transcribe', () => ({ transcribeCopilotVoice }));
vi.mock('@/lib/copilot/voice-log', () => ({ logCopilotVoice }));
vi.mock('@/lib/copilot/voice-vocabulary', () => ({ loadVoiceVocabulary }));
vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount,
  toErrorResponse: (error: unknown) =>
    Response.json(
      { error: error instanceof Error ? error.message : 'Forbidden' },
      { status: 403 }
    ),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit,
  rateLimitResponse: () =>
    Response.json({ error: 'Rate limit exceeded' }, { status: 429 }),
  RATE_LIMITS: {
    copilotVoice: { limit: 10, windowMs: 60_000 },
    copilotVoiceDaily: { limit: 60, windowMs: 86_400_000 },
  },
}));

import { readVoiceTranscript } from '@/lib/copilot/voice-quality';
import { POST } from './route';

const recording = Buffer.alloc(300, 1);

function post(base64 = recording.toString('base64'), platform?: string) {
  return POST(
    new Request('http://test/api/copilot/transcribe', {
      method: 'POST',
      body: JSON.stringify({
        audio: { base64, mimeType: 'audio/webm' },
        ...(platform ? { platform } : {}),
      }),
    })
  );
}

beforeEach(() => {
  vi.stubEnv('GEMINI_API_KEY', 'test-key');
  checkRateLimit.mockReset();
  getCurrentAccount.mockReset();
  transcribeCopilotVoice.mockReset();
  logCopilotVoice.mockReset();
  loadVoiceVocabulary.mockReset();
  loadVoiceVocabulary.mockResolvedValue(['Duo South County']);
  checkRateLimit.mockResolvedValue({ success: true });
  getCurrentAccount.mockResolvedValue({
    userId: 'user-1',
    accountId: 'account-1',
  });
});

describe('POST /api/copilot/transcribe', () => {
  it('[CPL-012] returns the transcript with its quality verdict', async () => {
    const voice = readVoiceTranscript({
      heard: 'ನಾಳೆ ಸಂಜೆ 5 ಗಂಟೆಗೆ ರಮೇಶ್ ಜೊತೆ ಸೈಟ್ ವಿಸಿಟ್',
      english: 'Site visit with Ramesh tomorrow at 5 pm',
      language: 'kn',
      clarity: 'clear',
      source: 'direct',
    });
    transcribeCopilotVoice.mockResolvedValue(voice);

    const response = await post(undefined, 'mobile');

    expect(response.status).toBe(200);
    expect(transcribeCopilotVoice).toHaveBeenCalledWith(
      recording,
      'audio/webm',
      ['Duo South County']
    );
    expect(loadVoiceVocabulary).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'account-1' })
    );
    expect(await response.json()).toEqual({ data: voice });
    expect(logCopilotVoice).toHaveBeenCalledWith({
      accountId: 'account-1',
      userId: 'user-1',
      platform: 'mobile',
      voice,
    });
  });

  it('[CPL-012] returns an unsure transcript for review rather than refusing it', async () => {
    transcribeCopilotVoice.mockResolvedValue(
      readVoiceTranscript({
        english: 'Call Suresh at 4',
        language: 'hi',
        clarity: 'unsure',
      })
    );

    const response = await post();
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.data.autoSend).toBe(false);
    expect(payload.data.reviewNote).toBeTruthy();
    expect(logCopilotVoice).toHaveBeenCalledWith(
      expect.objectContaining({ platform: 'web' })
    );
  });

  it('rejects malformed audio before transcription', async () => {
    const response = await post('not-base64');

    expect(response.status).toBe(400);
    expect(transcribeCopilotVoice).not.toHaveBeenCalled();
  });

  it('[CPL-012] logs no quality row when the transcriber failed', async () => {
    transcribeCopilotVoice.mockResolvedValue(null);

    const response = await post();

    expect(response.status).toBe(503);
    expect(await response.json()).toHaveProperty('error');
    expect(logCopilotVoice).not.toHaveBeenCalled();
  });

  it('returns a useful retry when no speech was understood', async () => {
    transcribeCopilotVoice.mockResolvedValue(readVoiceTranscript(null));

    const response = await post();

    expect(response.status).toBe(422);
    expect(await response.json()).toHaveProperty('error');
  });
});
