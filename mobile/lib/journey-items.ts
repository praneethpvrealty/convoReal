import { supabase } from '@/lib/supabase';
import type { JourneyItem, JourneyStage, JourneyStageNote } from '@/lib/types';

const JOURNEY_BRANCH_PAGE_SIZE = 1000;
const JOURNEY_NOTE_PAGE_SIZE = 500;

export async function loadJourneyStages(
  accountId: string
): Promise<JourneyStage[]> {
  const synced = await supabase.rpc('sync_journey_stages_from_pipeline', {
    p_account_id: accountId,
    p_pipeline_id: null,
  });
  if (!synced.error && Array.isArray(synced.data) && synced.data.length) {
    return synced.data as JourneyStage[];
  }
  const { data, error } = await supabase
    .from('journey_stages')
    .select('id, name, color, position, pipeline_stage_id')
    .not('pipeline_stage_id', 'is', null)
    .order('position');
  if (error) throw error;
  return (data ?? []) as JourneyStage[];
}

export async function loadJourneyItems(
  mode: 'buyer' | 'property',
  subjectId: string,
  hidden: boolean
): Promise<JourneyItem[]> {
  const rows: JourneyItem[] = [];
  let afterId: string | null = null;
  for (;;) {
    let query = supabase
      .from('journey_items')
      .select(
        'id, contact_id, property_id, stage_id, status, source, drop_reason, hidden, lead_interest, lead_interest_at, created_at, updated_at, ' +
          'contact:contacts(id, name, phone, classification), property:properties(id, title, property_code, location), ' +
          'deal:deals!deals_source_journey_item_id_fkey(id)'
      )
      .eq('hidden', hidden)
      .order('id', { ascending: true })
      .limit(JOURNEY_BRANCH_PAGE_SIZE);
    query =
      mode === 'buyer'
        ? query.eq('contact_id', subjectId)
        : query.eq('property_id', subjectId);
    if (afterId) query = query.gt('id', afterId);

    const { data, error } = await query;
    if (error) throw error;
    const page = (data ?? []) as unknown as JourneyItem[];
    rows.push(...page);
    if (page.length < JOURNEY_BRANCH_PAGE_SIZE) return rows;
    afterId = page[page.length - 1].id;
  }
}

export async function loadJourneyStageNotes(
  itemId: string
): Promise<JourneyStageNote[]> {
  const rows: JourneyStageNote[] = [];
  for (let from = 0; ; from += JOURNEY_NOTE_PAGE_SIZE) {
    const { data, error } = await supabase
      .from('journey_stage_notes')
      .select(
        'id, item_id, stage_id, stage_name, stage_color, note, created_by_name, created_at'
      )
      .eq('item_id', itemId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, from + JOURNEY_NOTE_PAGE_SIZE - 1);
    if (error) throw error;
    const page = (data ?? []) as JourneyStageNote[];
    rows.push(...page);
    if (page.length < JOURNEY_NOTE_PAGE_SIZE) return rows;
  }
}
