import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/ai/call-log', () => ({ logAiCall: vi.fn() }));
vi.mock('@/lib/ai/gemini-keys', () => ({
  classifyGeminiKeyFailure: (message: string) =>
    /quota/.test(message) ? 'exhausted' : null,
  withGeminiKeys: (
    _opts: unknown,
    call: (entry: { key: string; label: string }) => Promise<unknown>
  ) => call({ key: 'k', label: 'primary' }),
}));

import { synthesizeSpeech, toWav } from './speech';

afterEach(() => vi.unstubAllGlobals());

const reply = (data: Buffer, mimeType: string) =>
  Response.json({
    candidates: [
      {
        content: {
          parts: [{ inlineData: { data: data.toString('base64'), mimeType } }],
        },
      },
    ],
  });

describe('Helper Live speech', () => {
  it('[CPL-028] wraps raw audio as a playable file and leaves a file alone', () => {
    const wav = toWav(Buffer.alloc(8, 1), 'audio/L16;codec=pcm;rate=16000');
    expect(wav.subarray(0, 4).toString()).toBe('RIFF');
    expect(wav.readUInt32LE(24)).toBe(16_000);
    expect(wav.readUInt32LE(40)).toBe(8);
    expect(toWav(wav, 'audio/wav')).toBe(wav);
  });

  it('[CPL-028] tries the next model, but not after the key itself fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ error: { message: 'not found' } }, { status: 404 })
      )
      .mockResolvedValueOnce(reply(Buffer.alloc(4), 'audio/L16'));
    vi.stubGlobal('fetch', fetchMock);
    const wav = await synthesizeSpeech('ನಮಸ್ಕಾರ', 'kn');
    expect(wav.length).toBe(48);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      JSON.parse(fetchMock.mock.calls[1][1].body).generationConfig
    ).toMatchObject({
      responseModalities: ['AUDIO'],
      speechConfig: { languageCode: 'kn-IN' },
    });

    const spent = vi.fn(async () =>
      Response.json({ error: { message: 'quota' } }, { status: 429 })
    );
    vi.stubGlobal('fetch', spent);
    await expect(synthesizeSpeech('hello', 'en')).rejects.toThrow('quota');
    expect(spent).toHaveBeenCalledTimes(1);
  });
});
