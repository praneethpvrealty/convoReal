type Link = { account_id: string } | null | undefined;

/**
 * Drops a linked contact, property or liaison that belongs to another
 * workspace. Reminders and agendas read with the service role, which skips
 * RLS, and the foreign keys only check that the linked row exists, so each link
 * has to be compared with the event's own workspace before it is used or shown.
 */
export function withOwnLinks<T extends { account_id: string }>(row: T): T {
  const own: T & Partial<Record<'contact' | 'property' | 'liaison', unknown>> =
    { ...row };
  for (const key of ['contact', 'property', 'liaison'] as const) {
    const link = own[key] as Link;
    if (link && link.account_id !== row.account_id) {
      Object.assign(own, { [key]: null });
    }
  }
  return own;
}
