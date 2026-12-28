import type { SupabaseClient } from '@supabase/supabase-js';

import { loadAllPages } from '@/lib/calendar/calendar-data';
import { removeDealDocumentObjects } from '@/lib/deals/delete-deal';
import {
  DEAL_HAS_INVOICE,
  PIPELINE_HAS_INVOICE_MESSAGE,
} from '@/lib/deals/invoice-block';
import { setListingStatusFromDeal } from '@/lib/inventory/listing-status-sync';
import {
  propertyStatusForPipelineStage,
  type StageInput,
} from '@/lib/pipelines/stage-semantics';
import { ownDealDocumentKey } from '@/lib/storage/deal-documents';

const PAGE_SIZE = 1000;
const ID_CHUNK = 100;
const SYNC_BATCH = 5;
const HELD_STATUSES = ['Under Contract', 'Sold'];

interface DealRow {
  property_id: string | null;
  status: string | null;
  stage: StageInput | null;
}

export type DeletePipelineResult =
  | { ok: true; propertiesNotReopened: number }
  | {
      ok: false;
      status: 404 | 409 | 500;
      error: string;
      code?: typeof DEAL_HAS_INVOICE;
    };

/** Whether this deal is what put its property under contract or sold,
 *  by the rule sync_listing_status_from_deals applies. */
function holdsProperty(deal: DealRow): boolean {
  if (deal.status === 'won') return true;
  if (deal.status !== 'open' || !deal.stage) return false;
  const status = propertyStatusForPipelineStage(deal.stage);
  return !!status && HELD_STATUSES.includes(status);
}

function chunks<T>(rows: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

/**
 * Delete a pipeline and everything the cascade leaves behind: the deals'
 * stored files, and the status of the properties they held. The rows are
 * read first, because the cascade takes them, and the pipeline goes in
 * one statement, so a refusal keeps every deal.
 *
 * A reopened property does not message its interested buyers as a single
 * deal's delete does: one click here can reopen a whole book of them.
 */
export async function deletePipelineWithCleanup(
  ctx: { supabase: SupabaseClient; accountId: string },
  pipelineId: string
): Promise<DeletePipelineResult> {
  const { supabase, accountId } = ctx;

  let deals: DealRow[];
  let objects: string[];
  try {
    const [dealRows, documentRows] = await Promise.all([
      loadAllPages<DealRow>(async (from, to) => {
        const { data, error } = await supabase
          .from('deals')
          .select(
            'property_id, status, stage:pipeline_stages(name, stage_type)'
          )
          .eq('account_id', accountId)
          .eq('pipeline_id', pipelineId)
          .order('id')
          .range(from, to);
        if (error) throw error;
        return (data ?? []) as unknown as DealRow[];
      }, PAGE_SIZE),
      loadAllPages(async (from, to) => {
        const { data, error } = await supabase
          .from('deal_documents')
          .select('deal_id, storage_path, deal:deals!inner(pipeline_id)')
          .eq('account_id', accountId)
          .eq('deal.pipeline_id', pipelineId)
          .order('id')
          .range(from, to);
        if (error) throw error;
        return data ?? [];
      }, PAGE_SIZE),
    ]);
    deals = dealRows;
    objects = documentRows
      .map((row) =>
        ownDealDocumentKey(accountId, row.deal_id, row.storage_path)
      )
      .filter((path): path is string => path !== null);
  } catch (err) {
    console.error('[pipelines/delete] Deal lookup:', err);
    return {
      ok: false,
      status: 500,
      error:
        "Could not read this pipeline's deals, so it was not deleted. Try again.",
    };
  }

  const { data: deleted, error: deleteErr } = await supabase
    .from('pipelines')
    .delete()
    .eq('id', pipelineId)
    .eq('account_id', accountId)
    .select('id');
  if (deleteErr) {
    if (deleteErr.code === '23001') {
      return { ok: false, status: 409, error: deleteErr.message };
    }
    if (deleteErr.code === '23514') {
      const { data: invoiced } = await supabase
        .from('invoices')
        .select('id, deal:deals!inner(pipeline_id)')
        .eq('account_id', accountId)
        .eq('deal.pipeline_id', pipelineId)
        .neq('status', 'draft')
        .limit(1);
      if (invoiced?.length) {
        return {
          ok: false,
          status: 409,
          error: PIPELINE_HAS_INVOICE_MESSAGE,
          code: DEAL_HAS_INVOICE,
        };
      }
    }
    console.error('[pipelines/delete] Delete error:', deleteErr);
    return { ok: false, status: 500, error: 'Failed to delete pipeline' };
  }
  if (!deleted?.length) {
    return { ok: false, status: 404, error: 'Pipeline not found' };
  }

  for (const paths of chunks(objects, ID_CHUNK)) {
    if (!(await removeDealDocumentObjects(paths))) {
      console.warn(
        '[pipelines/delete] Deal document objects not removed:',
        pipelineId
      );
    }
  }

  return {
    ok: true,
    propertiesNotReopened: await reopenProperties(ctx, [
      ...new Set(
        deals
          .filter(holdsProperty)
          .map((deal) => deal.property_id)
          .filter((id): id is string => !!id)
      ),
    ]),
  };
}

/** Recomputes the held properties from the deals that remain, leaving
 *  alone one whose status has since been set to something else by hand.
 *  Returns how many could not be done. */
async function reopenProperties(
  ctx: { supabase: SupabaseClient; accountId: string },
  propertyIds: string[]
): Promise<number> {
  let failed = 0;
  for (const ids of chunks(propertyIds, ID_CHUNK)) {
    const { data, error } = await ctx.supabase
      .from('properties')
      .select('id')
      .eq('account_id', ctx.accountId)
      .in('id', ids)
      .in('status', HELD_STATUSES);
    if (error) {
      console.error('[pipelines/delete] Property lookup:', error);
      failed += ids.length;
      continue;
    }
    for (const batch of chunks(data ?? [], SYNC_BATCH)) {
      const synced = await Promise.all(
        batch.map((property) =>
          setListingStatusFromDeal(
            ctx.supabase,
            ctx.accountId,
            property.id,
            'Available',
            { notifyBuyers: false }
          )
        )
      );
      failed += synced.filter((ok) => !ok).length;
    }
  }
  return failed;
}
