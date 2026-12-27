-- Private bucket for contact photos. Every read and write goes through
-- /api/contacts/[id]/photo and /api/contacts/photos, which check account
-- membership and hand out short-lived signed links, so the bucket has no
-- storage policies. contacts.avatar_url holds "contact-photos/<account>/<file>".
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'contact-photos',
  'contact-photos',
  FALSE,
  1048576,
  ARRAY['image/jpeg']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;
