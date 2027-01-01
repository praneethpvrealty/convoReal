-- Not additive: rewrites saved settings. Apply once the change is in main.
--
-- Client quiet hours end at 7:30 AM by default. A stored 21:00-08:00 is
-- the old default or a deliberate choice of the same hours; the two
-- cannot be told apart and the owner chose to move both. Any other
-- saved period is left alone.
ALTER TABLE public.accounts
  ALTER COLUMN client_quiet_hours_end SET DEFAULT '07:30';

UPDATE public.accounts
   SET client_quiet_hours_end = '07:30'
 WHERE client_quiet_hours_start = '21:00'
   AND client_quiet_hours_end = '08:00';
