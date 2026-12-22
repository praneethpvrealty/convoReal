const RECORD_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const SHARE_PREFILL_MAX_CONTACTS = 20;

export function readShareContactIds(raw: unknown): string[] {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') return [];
  return [
    ...new Set(
      value
        .split(',')
        .map((id) => id.trim())
        .filter((id) => RECORD_ID.test(id))
    ),
  ].slice(0, SHARE_PREFILL_MAX_CONTACTS);
}
