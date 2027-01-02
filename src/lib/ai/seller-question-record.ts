import type { ParsedPropertyDraft } from '@/lib/ai/gemini';
import {
  mutatePropertyDraft,
  type PropertyDraftSessionRow,
} from '@/lib/ai/draft-sessions';
import { askSellerQuestion } from '@/lib/ai/seller-intake';
import { supabaseAdmin } from '@/lib/supabase/admin';

export async function recordSellerQuestion(
  session: Pick<PropertyDraftSessionRow, 'id' | 'draft_data'>
): Promise<ParsedPropertyDraft | null> {
  if (!session.draft_data?.seller_intake) return session.draft_data;
  const saved = await mutatePropertyDraft(
    supabaseAdmin(),
    session.id,
    (row) => ({
      draft_data: askSellerQuestion(row.draft_data),
      status: row.status,
    })
  );
  if (saved.status === 'ok') return saved.row.draft_data;
  if (saved.status === 'gone') return null;
  throw new Error(`seller question not saved: ${saved.status}`);
}
