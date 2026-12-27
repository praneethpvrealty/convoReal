export const VOICE_LANGUAGES = ['en', 'hi', 'kn', 'te', 'ta'] as const;

export type CopilotVoiceLanguage = (typeof VOICE_LANGUAGES)[number];

export const VOICE_LANGUAGE_NAMES: Record<CopilotVoiceLanguage, string> = {
  en: 'English',
  hi: 'Hindi',
  kn: 'Kannada',
  te: 'Telugu',
  ta: 'Tamil',
};

export type CopilotVoiceClarity = 'clear' | 'unsure' | 'unclear';

export interface CopilotVoiceTranscript {
  transcript: string;
  heard: string;
  language: CopilotVoiceLanguage | 'other';
  languageName: string | null;
  clarity: CopilotVoiceClarity;
  autoSend: boolean;
  /** Said to the Helper, not picked up from around the member. Only Live,
   *  which decides by itself when speech ended, needs it to run a task. */
  direct: boolean;
  reviewNote: string | null;
}

const MAX_TRANSCRIPT_CHARS = 500;

function isVoiceLanguage(value: unknown): value is CopilotVoiceLanguage {
  return VOICE_LANGUAGES.includes(value as CopilotVoiceLanguage);
}

function isClarity(value: unknown): value is CopilotVoiceClarity {
  return value === 'clear' || value === 'unsure' || value === 'unclear';
}

function clean(value: unknown): string {
  return typeof value === 'string'
    ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_TRANSCRIPT_CHARS)
    : '';
}

export const VOICE_LANGUAGES_LIST = VOICE_LANGUAGES.map(
  (code) => VOICE_LANGUAGE_NAMES[code]
).join(', ');

export function readVoiceTranscript(raw: unknown): CopilotVoiceTranscript {
  const body = (raw ?? {}) as {
    heard?: unknown;
    english?: unknown;
    language?: unknown;
    clarity?: unknown;
    source?: unknown;
  };
  const silent = body.source === 'none';
  const transcript = silent ? '' : clean(body.english);
  const heard = silent ? '' : clean(body.heard) || transcript;
  const language = isVoiceLanguage(body.language) ? body.language : 'other';
  const clarity: CopilotVoiceClarity = !transcript
    ? 'unclear'
    : isClarity(body.clarity)
      ? body.clarity
      : 'unsure';
  const autoSend =
    clarity === 'clear' && language !== 'other' && transcript.length >= 2;
  const reviewNote = autoSend
    ? null
    : language === 'other' && transcript
      ? `I can take spoken instructions in ${VOICE_LANGUAGES_LIST}. Check the text below and tap send.`
      : !transcript
        ? null
        : clarity === 'unclear'
          ? 'I could only make out part of that. Check the text below and tap send, or try again.'
          : 'I was not sure I heard every word. Check the text below and tap send.';
  return {
    transcript,
    heard,
    language,
    languageName: language === 'other' ? null : VOICE_LANGUAGE_NAMES[language],
    clarity,
    autoSend,
    direct: Boolean(transcript) && body.source === 'direct',
    reviewNote,
  };
}

export function heardCaption(voice: {
  heard?: string | null;
  languageName?: string | null;
  transcript?: string | null;
}): string | null {
  const heard = voice.heard?.trim();
  if (!heard || heard === voice.transcript?.trim()) return null;
  return voice.languageName
    ? `Heard in ${voice.languageName}: ${heard}`
    : `Heard: ${heard}`;
}
