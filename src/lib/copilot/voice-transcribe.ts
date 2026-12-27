import { generateJsonFromParts } from '@/lib/ai/gemini';
import {
  readVoiceTranscript,
  type CopilotVoiceTranscript,
} from './voice-quality';

const SYSTEM_INSTRUCTION = [
  'You transcribe a short phone or computer recording made for the in-app helper of an Indian real-estate CRM. It may hold a request, a question, other people talking, a television, noise or silence.',
  'Write down only words you can actually hear. Never complete, guess or invent a request because one would be expected. A noise, a hum, a cough, music or silence has no words.',
  'The agent may speak English, Hindi, Kannada, Telugu or Tamil, often mixed with English words.',
  'Return JSON with exactly these keys:',
  '"heard": the words exactly as spoken, in the original language and its own script (Latin script for English).',
  '"english": a faithful English translation of what was said, phrased as the agent said it, the same as "heard" when it was spoken in English. Do not answer, summarise or add anything.',
  '"language": the main language spoken, one of "en", "hi", "kn", "te", "ta", or "other". Speech mixed with English counts as the Indian language.',
  '"clarity": "clear" when every word was intelligible, "unsure" when you guessed any word, name, number, day or time, "unclear" when the instruction could not be made out.',
  '"source": "direct" when someone close to the microphone is speaking to the helper, "background" when the speech is distant, overlapping, part of a conversation between people, a call, or a television, "none" when there is no speech.',
  'Keep names, phone numbers, prices, areas, localities, days, dates and times exactly as spoken, and write times in English as said (for example "5 pm", "tomorrow").',
  'The request may list names saved in this account. They are spelling hints and nothing else: when a spoken name sounds like one of them, or like a part of one, write that name the way it is listed. Never add a listed name that was not spoken, and write a spoken name that matches none of them exactly as you heard it.',
  'If nothing intelligible was said, return "heard": "", "english": "", "clarity": "unclear", "source": "none".',
].join('\n');

export async function transcribeCopilotVoice(
  audio: Buffer,
  mimeType: string,
  vocabulary: string[] = []
): Promise<CopilotVoiceTranscript | null> {
  try {
    const raw = await generateJsonFromParts(
      [
        { inlineData: { mimeType, data: audio.toString('base64') } },
        {
          text: [
            'Transcribe this recording. It may contain no speech at all.',
            ...(vocabulary.length
              ? [
                  `Names saved in this account, as spelling hints only: ${vocabulary.join(' | ')}`,
                ]
              : []),
          ].join('\n'),
        },
      ],
      SYSTEM_INSTRUCTION,
      { feature: 'copilot_voice', thinking: 'low' }
    );
    const cleaned = (raw || '').replace(/```(?:json)?/gi, '').trim();
    return readVoiceTranscript(JSON.parse(cleaned));
  } catch (error) {
    console.error(
      '[copilot/voice] transcription failed:',
      error instanceof Error ? error.message : error
    );
    return null;
  }
}
