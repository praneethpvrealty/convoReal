import { beforeEach, describe, expect, it, vi } from 'vitest';

const { generateJsonFromParts } = vi.hoisted(() => ({
  generateJsonFromParts: vi.fn(),
}));

vi.mock('@/lib/ai/gemini', () => ({ generateJsonFromParts }));

import { transcribeCopilotVoice } from './voice-transcribe';

const audio = Buffer.alloc(300, 1);

beforeEach(() => {
  generateJsonFromParts.mockReset();
});

describe('transcribeCopilotVoice', () => {
  it('[CPL-012] sends the recording once and reads the verdict', async () => {
    generateJsonFromParts.mockResolvedValue(
      '```json\n{"heard":"நாளை மாலை 5 மணிக்கு கால்","english":"Call tomorrow at 5 pm","language":"ta","clarity":"clear","source":"direct"}\n```'
    );
    const voice = await transcribeCopilotVoice(audio, 'audio/webm');
    expect(generateJsonFromParts).toHaveBeenCalledTimes(1);
    const [parts, system] = generateJsonFromParts.mock.calls[0];
    expect(parts[0]).toEqual({
      inlineData: { mimeType: 'audio/webm', data: audio.toString('base64') },
    });
    for (const language of ['Hindi', 'Kannada', 'Telugu', 'Tamil']) {
      expect(system).toContain(language);
    }
    expect(voice).toMatchObject({
      transcript: 'Call tomorrow at 5 pm',
      language: 'ta',
      languageName: 'Tamil',
      autoSend: true,
    });
  });

  it('[CPL-032] passes the account’s names as spelling hints, never as words to add', async () => {
    generateJsonFromParts.mockResolvedValue(
      '{"heard":"Duo City","english":"Duo City","language":"en","clarity":"clear","source":"direct"}'
    );
    await transcribeCopilotVoice(audio, 'audio/webm', [
      'Duo South County',
      'Purva Atmosphere',
    ]);
    const [parts, system] = generateJsonFromParts.mock.calls[0];
    expect(parts[1].text).toContain(
      'Names saved in this account, as spelling hints only: Duo South County | Purva Atmosphere'
    );
    expect(system).toContain('Never add a listed name that was not spoken');

    await transcribeCopilotVoice(audio, 'audio/webm');
    expect(generateJsonFromParts.mock.calls[1][0][1].text).toBe(
      'Transcribe this recording. It may contain no speech at all.'
    );
  });

  it('[CPL-033] asks the model to write the transcript without long reasoning first', async () => {
    generateJsonFromParts.mockResolvedValue('{"heard":"","english":""}');
    await transcribeCopilotVoice(audio, 'audio/webm');
    expect(generateJsonFromParts.mock.calls[0][2]).toEqual({
      feature: 'copilot_voice',
      thinking: 'low',
    });
  });

  it('[CPL-012] reports a failed transcription instead of a verdict', async () => {
    generateJsonFromParts.mockResolvedValue('Sure! Here is the transcript');
    expect(await transcribeCopilotVoice(audio, 'audio/mp4')).toBeNull();
    generateJsonFromParts.mockRejectedValue(new Error('quota'));
    expect(await transcribeCopilotVoice(audio, 'audio/mp4')).toBeNull();
  });

  it('[CPL-012] keeps a real silent verdict as unclear', async () => {
    generateJsonFromParts.mockResolvedValue(
      '{"heard":"","english":"","language":"en","clarity":"unclear"}'
    );
    expect(await transcribeCopilotVoice(audio, 'audio/mp4')).toMatchObject({
      transcript: '',
      clarity: 'unclear',
      autoSend: false,
    });
  });
});
