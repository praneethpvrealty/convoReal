import { supabaseAdmin } from '@/lib/supabase/admin';
import type { CopilotPlatform } from './platform';
import type { CopilotVoiceTranscript } from './voice-quality';

export function logCopilotVoice(input: {
  accountId: string;
  userId: string;
  platform: CopilotPlatform;
  voice: CopilotVoiceTranscript;
}): void {
  void supabaseAdmin()
    .from('copilot_voice_transcripts')
    .insert({
      account_id: input.accountId,
      user_id: input.userId,
      platform: input.platform,
      language: input.voice.language,
      clarity: input.voice.clarity,
      auto_send: input.voice.autoSend,
      heard: input.voice.heard,
      english: input.voice.transcript,
    })
    .then(({ error }) => {
      if (error) console.warn('[copilot/voice] log failed:', error.message);
    });
}
