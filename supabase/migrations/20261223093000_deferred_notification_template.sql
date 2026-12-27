ALTER TABLE deferred_notification_deliveries
  ADD COLUMN IF NOT EXISTS whatsapp_template JSONB;
