-- What a platform admin says the bot should have added, removed or
-- changed, message by message, beside the good/bad verdict.
ALTER TABLE public.bot_thread_reviews
  ADD COLUMN IF NOT EXISTS admin_feedback JSONB NOT NULL DEFAULT '[]'::jsonb;
