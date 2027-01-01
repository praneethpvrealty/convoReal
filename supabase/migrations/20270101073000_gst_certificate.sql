ALTER TABLE invoice_settings
  ADD COLUMN IF NOT EXISTS gst_certificate_path TEXT,
  ADD COLUMN IF NOT EXISTS gst_certificate_name TEXT,
  ADD COLUMN IF NOT EXISTS gst_certificate_mime_type TEXT,
  ADD COLUMN IF NOT EXISTS gst_certificate_uploaded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS gst_certificate_details JSONB;

COMMENT ON COLUMN invoice_settings.gst_certificate_path IS
  'The agency''s GST registration certificate in the private agency-documents bucket. Set only by the upload route.';
COMMENT ON COLUMN invoice_settings.gst_certificate_details IS
  'AI read-out of the certificate, proposed to an admin. Never authoritative: the letterhead changes only when an admin saves it.';

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'agency-documents',
  'agency-documents',
  FALSE,
  4194304,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO NOTHING;
