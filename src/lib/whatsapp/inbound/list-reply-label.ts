import { supabaseAdmin } from '@/lib/supabase/admin';

const PROPERTY_REPLY_PREFIXES = ['share_property_yes:'];

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function expandTruncatedLabel(
  received: string,
  fullTitle: string | null | undefined
): string {
  const full = fullTitle?.trim();
  if (!full) return received;
  const stem = received
    .trim()
    .replace(/(…|\.\.\.)$/, '')
    .trimEnd();
  if (!stem || stem.length >= full.length) return received;
  return full.startsWith(stem) ? full : received;
}

export function propertyIdFromReplyId(replyId: string | null): string | null {
  if (!replyId) return null;
  const prefix = PROPERTY_REPLY_PREFIXES.find((p) => replyId.startsWith(p));
  if (!prefix) return null;
  const id = replyId.slice(prefix.length);
  return UUID_RE.test(id) ? id : null;
}

export async function resolveInteractiveReplyLabel(
  accountId: string,
  replyId: string | null,
  received: string | null
): Promise<string | null> {
  const propertyId = propertyIdFromReplyId(replyId);
  if (!propertyId || !received) return received;
  try {
    const { data } = await supabaseAdmin()
      .from('properties')
      .select('title')
      .eq('account_id', accountId)
      .eq('id', propertyId)
      .maybeSingle();
    return expandTruncatedLabel(
      received,
      (data as { title?: string | null } | null)?.title
    );
  } catch {
    return received;
  }
}
