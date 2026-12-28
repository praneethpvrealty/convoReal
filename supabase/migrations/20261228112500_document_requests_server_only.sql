ALTER POLICY "Public can insert document requests" ON property_document_requests
  WITH CHECK (false);

COMMENT ON POLICY "Public can insert document requests" ON property_document_requests IS
  'Refuses every direct insert. Document requests are created by the API routes with the service role.';
