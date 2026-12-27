-- The bot-pause-resumes cron looks up conversations whose
-- agent-reply pause has just run out. Only a few rows carry a pause at
-- any time, so a partial index keeps that lookup off the whole table.
CREATE INDEX IF NOT EXISTS conversations_bot_paused_until_idx
  ON public.conversations (bot_paused_until)
  WHERE bot_paused_until IS NOT NULL AND bot_paused_at IS NULL;
