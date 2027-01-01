-- ============================================================
-- Mark the entries of a deal link's access log that a workspace member
-- caused by opening the link from a chat, so they are not read as the
-- stakeholder's own (INB-075). NULL means the stakeholder.
--
-- Purely additive: one nullable column. Apply before the code that
-- selects it is deployed.
-- ============================================================

ALTER TABLE deal_share_access_log
  ADD COLUMN IF NOT EXISTS by_member BOOLEAN;

COMMENT ON COLUMN deal_share_access_log.by_member IS
  'TRUE when a workspace member opened the link from a chat; NULL for the stakeholder.';
