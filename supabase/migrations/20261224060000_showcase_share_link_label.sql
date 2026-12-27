-- ============================================================
-- 20261224060000_showcase_share_link_label.sql
--
-- A share instance (?s=, migration 173) is known in Pulse only by when
-- it was made: "guest via link shared 2 hours ago". A member who shares
-- several lists in a morning cannot tell which one a visit came from.
-- The share now keeps the name of what was shared, and Pulse shows it.
-- Rows written before this stay unnamed and read as they did.
-- ============================================================

ALTER TABLE showcase_share_links
  ADD COLUMN IF NOT EXISTS label TEXT;

COMMENT ON COLUMN showcase_share_links.label IS
  'What was shared, in the sharer''s words (a Helper result''s title); NULL for a plain showcase share';
