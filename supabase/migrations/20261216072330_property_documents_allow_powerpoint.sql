-- property-documents accepted PDF, Word and Excel but not PowerPoint,
-- so a .pptx brochure forwarded to the WhatsApp intake bot was read by
-- the model and then refused by storage, and the whole intake answered
-- "Failed to parse listing". WhatsApp carries both PowerPoint types as
-- documents (src/lib/whatsapp/media-kinds.ts), so the bucket takes them.

UPDATE storage.buckets
SET allowed_mime_types = ARRAY(
  SELECT DISTINCT unnest(
    allowed_mime_types || ARRAY[
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    ]
  )
)
WHERE id = 'property-documents'
  AND allowed_mime_types IS NOT NULL;
