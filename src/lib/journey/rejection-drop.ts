import type { SupabaseClient } from '@supabase/supabase-js';

import { PAST_ENQUIRY_STAGE_KINDS } from '@/components/journey/shared';
import { writeJourneyEvent } from './events';

export const REJECTED_FROM_WHATSAPP_REASON =
  'Lead said not interested on WhatsApp';

type Stage = { stage_kind: string | null };

/**
 * A lead's no on a listing drops the open contact×property branch, so
 * the Journey and the Board stop carrying an enquiry the lead turned
 * down. A branch at a closing or won stage is a transaction in flight
 * and is left for the agent.
 */
export async function dropRejectedJourneyBranches(
  db: SupabaseClient,
  {
    accountId,
    contactId,
    propertyIds,
    reason = REJECTED_FROM_WHATSAPP_REASON,
  }: {
    accountId: string;
    contactId: string;
    propertyIds: string[];
    reason?: string;
  }
): Promise<string[]> {
  if (propertyIds.length === 0) return [];
  const { data, error } = await db
    .from('journey_items')
    .select(
      'id, stage_id, stage:journey_stages!journey_items_stage_id_fkey(stage_kind)'
    )
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .in('property_id', propertyIds)
    .eq('status', 'active');
  if (error) {
    console.error('[journey/rejection-drop] read failed:', error.message);
    return [];
  }

  const past = PAST_ENQUIRY_STAGE_KINDS as readonly string[];
  const rows = (data ?? []) as Array<{
    id: string;
    stage_id: string;
    stage: Stage | Stage[] | null;
  }>;
  const droppedIds: string[] = [];
  for (const row of rows) {
    const stage = Array.isArray(row.stage) ? (row.stage[0] ?? null) : row.stage;
    if (stage?.stage_kind && past.includes(stage.stage_kind)) continue;
    const now = new Date().toISOString();
    const { error: dropError } = await db
      .from('journey_items')
      .update({
        status: 'dropped',
        drop_reason: reason,
        dropped_at: now,
        updated_at: now,
      })
      .eq('id', row.id)
      .eq('account_id', accountId)
      .eq('status', 'active');
    if (dropError) {
      console.error(
        '[journey/rejection-drop] drop failed:',
        row.id,
        dropError.message
      );
      continue;
    }
    droppedIds.push(row.id);
    const event = await writeJourneyEvent({
      db,
      accountId,
      itemId: row.id,
      eventType: 'dropped',
      createdBy: null,
      fromStageId: row.stage_id,
      toStageId: row.stage_id,
      reason,
    });
    if (!event.ok) {
      console.error('[journey/rejection-drop] event failed:', event.error);
    }
  }
  return droppedIds;
}
