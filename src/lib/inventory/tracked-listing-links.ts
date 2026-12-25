import type { SupabaseClient } from '@supabase/supabase-js';
import { LISTING_SHARE_TEXT_COLUMNS } from '@/lib/copilot/live/listing-share-text';
import { propertyShowcaseUrl } from '@/lib/share-message-builder';
import { accountShowcaseBase } from '@/lib/showcase/account-showcase-url';
import { isListedOnShowcase } from '@/lib/showcase/listed-statuses';
import type { Property } from '@/types';
import { withheldFromCoBrokers } from './showcase-audience';
import { mintShowcaseShareLink } from './showcase-share-mint';
import { withShowcaseVisitor } from './showcase-share-scope';

interface LinkContext {
  supabase: SupabaseClient;
  accountId: string;
  userId: string;
}

/** The listings that may go to this contact, in the order asked for. */
export async function shareableListings(
  ctx: Pick<LinkContext, 'supabase' | 'accountId'>,
  ids: string[],
  contact: { classification: string | null } | null
): Promise<{ listed: Property[]; withheld: number }> {
  const { data, error } = await ctx.supabase
    .from('properties')
    .select(
      `id, is_published, showcase_audience, ${LISTING_SHARE_TEXT_COLUMNS}`
    )
    .eq('account_id', ctx.accountId)
    .in('id', ids);
  if (error) throw error;
  const rows = (data ?? []) as unknown as Property[];
  const onShowcase = ids.flatMap((id) =>
    rows.filter((row) => row.id === id && isListedOnShowcase(row))
  );
  const held = new Set(
    withheldFromCoBrokers(onShowcase, {
      coBrokerAudience: false,
      recipients: contact ? [contact] : [],
    })
  );
  return {
    listed: onShowcase.filter((row) => !held.has(row)),
    withheld: held.size,
  };
}

/** One tracked link per listing; opens show in Pulse → Shared links. */
export async function trackedListingLinks(
  ctx: LinkContext,
  input: { listed: Property[]; label: string; contactId?: string }
): Promise<{
  shareId: string;
  base: string;
  codes: string[];
  links: Record<string, string>;
}> {
  const codes = input.listed.map((row) => row.property_code || row.id);
  const shareId = await mintShowcaseShareLink(ctx.supabase, {
    accountId: ctx.accountId,
    userId: ctx.userId,
    pinnedIds: codes,
    label: input.label,
    contactId: input.contactId,
  });
  const base = await accountShowcaseBase(ctx.supabase, ctx.accountId);
  const links = Object.fromEntries(
    input.listed.map((row) => {
      const url = `${propertyShowcaseUrl(base, row)}&s=${shareId}`;
      return [
        row.id,
        input.contactId ? withShowcaseVisitor(url, input.contactId) : url,
      ];
    })
  );
  return { shareId, base, codes, links };
}
