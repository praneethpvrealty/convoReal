import { generateJsonFromParts } from '@/lib/ai/gemini';
import {
  readVoiceTranscript,
  type CopilotVoiceTranscript,
} from './voice-quality';

const SYSTEM_INSTRUCTION = [
  "You transcribe what an Indian real-estate agent says to their CRM's in-app helper: usually an instruction such as scheduling a site visit, a call or a reminder, sometimes a question.",
  'The agent may speak English, Hindi, Kannada, Telugu or Tamil, often mixed with English words.',
  'Return JSON with exactly these keys:',
  '"heard": the words exactly as spoken, in the original language and its own script (Latin script for English).',
  '"english": a faithful English translation of what was said, phrased as the agent said it, the same as "heard" when it was spoken in English. Do not answer, summarise or add anything.',
  '"language": the main language spoken, one of "en", "hi", "kn", "te", "ta", or "other". Speech mixed with English counts as the Indian language.',
  '"clarity": "clear" when every word was intelligible, "unsure" when you guessed any word, name, number, day or time, "unclear" when the instruction could not be made out.',
  'Keep names, phone numbers, prices, areas, localities, days, dates and times exactly as spoken, and write times in English as said (for example "5 pm", "tomorrow").',
  'If nothing intelligible was said, return "heard": "", "english": "", "clarity": "unclear".',
].join('\n');

export async function transcribeCopilotVoice(
  audio: Buffer,
  mimeType: string
): Promise<CopilotVoiceTranscript> {
  try {
    const raw = await generateJsonFromParts(
      [
        { inlineData: { mimeType, data: audio.toString('base64') } },
        { text: 'Transcribe this instruction.' },
      ],
      SYSTEM_INSTRUCTION,
      { feature: 'copilot_voice' }
    );
    const cleaned = (raw || '').replace(/```(?:json)?/gi, '').trim();
    return readVoiceTranscript(JSON.parse(cleaned));
  } catch (error) {
    console.error(
      '[copilot/voice] transcription failed:',
      error instanceof Error ? error.message : error
    );
    return readVoiceTranscript(null);
  }
}
