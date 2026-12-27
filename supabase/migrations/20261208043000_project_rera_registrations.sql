-- A larger project is registered phase by phase, so it holds several
-- RERA numbers. Each entry is {"number", "covers"}: the registration
-- number and the phase, block or towers it covers. `rera_number` keeps
-- mirroring the first entry, and a row saved before this column existed
-- is read as a single registration from `rera_number`.

ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS rera_registrations JSONB NOT NULL DEFAULT '[]'::jsonb;
