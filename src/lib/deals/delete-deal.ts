import type { SupabaseClient } from '@supabase/supabase-js';

import { DEAL_DOCUMENT_BUCKET } from '@/lib/invoices/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  DEAL_HAS_INVOICE,
  dealHasInvoiceMessage,
} from '@/lib/deals/invoice-block';
import { setListingStatusFromDeal } from '@/lib/inventory/listing-status-sync';

export type DeleteDealResult =
  | { ok: true }
  | {
      ok: false;
      status: 404 | 409 | 500;
      error: string;
      code?: typeof DEAL_HAS_INVOICE;
    };

/** A document's object in the deal-documents bucket, or null when its
 *  path is not one of this deal's own. */
export function dealDocumentObject(
  accountId: string,
  dealId: string,
  storagePath: unknown
): string | null {
  return typeof storagePath === 'string' &&
    !storagePath.includes('..') &&
    storagePath.startsWith(`${DEAL_DOCUMENT_BUCKET}/${accountId}/${dealId}/`)
    ? storagePath.slice(DEAL_DOCUMENT_BUCKET.length + 1)
    : null;
}

export async function removeDealDocumentObjects(
  objects: string[]
): Promise<boolean> {
  const { error } = await supabaseAdmin()
    .storage.from(DEAL_DOCUMENT_BUCKET)
    .remove(objects);
  return !error;
}

/**
 * Delete a deal the way DELETE /api/deals/[id] does, so the journey can
 * remove a branch's deal with the same care: the document objects are
 * read before the cascade takes their rows, removed from the bucket
 * afterwards, and the property is released. Shared with that route so
 * the two cannot drift.
 */
export async function deleteDealWithCleanup(
  ctx: { supabase: SupabaseClient; accountId: string },
  dealId: string
): Promise<DeleteDealResult> {
  const { data: deal, error: dealErr } = await ctx.supabase
    .from('deals')
    .select('property_id')
    .eq('id', dealId)
    .eq('account_id', ctx.accountId)
    .maybeSingle();
  if (dealErr) {
    console.error('[deals/delete] Deal lookup:', dealErr);
    return {
      ok: false,
      status: 500,
      error: 'Could not read this deal, so it was not deleted. Try again.',
    };
  }
  if (!deal) {
    return { ok: false, status: 404, error: 'Deal not found' };
  }

  const { data: docs, error: docsErr } = await ctx.supabase
    .from('deal_documents')
    .select('storage_path')
    .eq('deal_id', dealId)
    .eq('account_id', ctx.accountId);
  if (docsErr) {
    console.error('[deals/delete] Document lookup:', docsErr);
    return {
      ok: false,
      status: 500,
      error:
        "Could not read this deal's documents, so it was not deleted. Try again.",
    };
  }

  const { data: deleted, error: deleteErr } = await ctx.supabase
    .from('deals')
    .delete()
    .eq('id', dealId)
    .eq('account_id', ctx.accountId)
    .select('id');
  if (deleteErr) {
    if (deleteErr.code === '23514') {
      const { data: invoices } = await ctx.supabase
        .from('invoices')
        .select('invoice_number')
        .eq('deal_id', dealId)
        .eq('account_id', ctx.accountId)
        .neq('status', 'draft')
        .order('created_at');
      if (invoices?.length) {
        return {
          ok: false,
          status: 409,
          error: dealHasInvoiceMessage(
            invoices.map((invoice) => invoice.invoice_number)
          ),
          code: DEAL_HAS_INVOICE,
        };
      }
    }
    console.error('[deals/delete] Delete error:', deleteErr);
    return {
      ok: false,
      status: 500,
      error: deleteErr.message ?? 'Failed to delete deal',
    };
  }
  if (!deleted?.length) {
    return { ok: false, status: 404, error: 'Deal not found' };
  }

  const orphaned = (docs ?? [])
    .map((doc) => dealDocumentObject(ctx.accountId, dealId, doc.storage_path))
    .filter((path): path is string => path !== null);
  if (orphaned.length > 0 && !(await removeDealDocumentObjects(orphaned))) {
    console.warn('[deals/delete] Deal document objects not removed:', dealId);
  }

  if (deal.property_id) {
    const released = await setListingStatusFromDeal(
      ctx.supabase,
      ctx.accountId,
      deal.property_id,
      'Available'
    );
    if (!released) {
      console.warn('[deals/delete] Property not released:', deal.property_id);
    }
  }

  return { ok: true };
}
