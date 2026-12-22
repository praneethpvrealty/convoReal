import { logAiCall } from '@/lib/ai/call-log';
import { classifyGeminiKeyFailure, withGeminiKeys } from '@/lib/ai/gemini-keys';
import type { LanguageCode } from '@/lib/languages';

export const SPEECH_MAX_CHARS = 400;

const SPEECH_MODELS = [
  ...(process.env.GEMINI_TTS_MODEL ? [process.env.GEMINI_TTS_MODEL] : []),
  'gemini-3.8-flash-lite-tts',
  'gemini-3.8-flash-tts',
  'gemini-3.1-flash-tts-preview',
];
const VOICE = 'Kore';
const DEFAULT_RATE = 24_000;

export function toWav(audio: Buffer, mimeType: string): Buffer {
  if (audio.subarray(0, 4).toString('latin1') === 'RIFF') return audio;
  const rate = Number(/rate=(\d+)/i.exec(mimeType)?.[1]) || DEFAULT_RATE;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(36 + audio.length, 4);
  header.write('WAVEfmt ', 8, 'latin1');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'latin1');
  header.writeUInt32LE(audio.length, 40);
  return Buffer.concat([header, audio]);
}

async function requestSpeech(
  model: string,
  apiKey: string,
  text: string,
  language: LanguageCode,
  signal?: AbortSignal
): Promise<Buffer> {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            languageCode: `${language}-IN`,
            voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } },
          },
        },
      }),
      signal,
    }
  );
  const payload = (await response.json().catch(() => ({}))) as {
    error?: { message?: string };
    candidates?: Array<{
      content?: {
        parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }>;
      };
    }>;
  };
  if (!response.ok) {
    throw new Error(
      payload.error?.message || `Speech request failed (${response.status})`
    );
  }
  const audio = payload.candidates?.[0]?.content?.parts?.find(
    (part) => part.inlineData?.data
  )?.inlineData;
  if (!audio?.data) throw new Error('No speech returned');
  return toWav(Buffer.from(audio.data, 'base64'), audio.mimeType ?? '');
}

export async function synthesizeSpeech(
  text: string,
  language: LanguageCode,
  signal?: AbortSignal
): Promise<Buffer> {
  return withGeminiKeys({}, async (entry) => {
    let lastError: unknown;
    for (const model of SPEECH_MODELS) {
      const startedAt = Date.now();
      const log = (success: boolean, errorMessage?: string) =>
        logAiCall({
          keyLabel: entry.label,
          feature: 'copilot_speech',
          model,
          success,
          errorMessage,
          latencyMs: Date.now() - startedAt,
          jsonMode: false,
          hasMedia: true,
          promptChars: text.length,
        });
      try {
        const wav = await requestSpeech(
          model,
          entry.key,
          text,
          language,
          signal
        );
        log(true);
        return wav;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log(false, message);
        lastError = error;
        if (signal?.aborted || classifyGeminiKeyFailure(message)) throw error;
      }
    }
    throw lastError;
  });
}
