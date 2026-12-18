-- ============================================================
-- copilot_commands.undone_at — Undo for Helper record updates.
--
-- A confirmed "update_property" / "update_contact" card stores the
-- values it replaced in payload.before and the record's updated_at
-- after the write in payload.after_updated_at. Undo restores those
-- values only while the record still carries that updated_at (the
-- restore changes it, so only one tap or device can win), then stamps
-- undone_at so later taps report the finished undo.
--
-- Written only by service-role code (src/lib/copilot/command-store.ts)
-- with account_id set from the authenticated caller.
--
-- Purely additive: one nullable column.
-- ============================================================

ALTER TABLE public.copilot_commands
  ADD COLUMN IF NOT EXISTS undone_at TIMESTAMPTZ;

COMMENT ON COLUMN public.copilot_commands.undone_at IS
  'When a confirmed record update was undone from its Helper card. NULL while the change stands.';
