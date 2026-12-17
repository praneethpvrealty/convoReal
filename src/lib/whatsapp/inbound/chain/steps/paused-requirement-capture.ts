import { captureStatedRequirement } from '@/lib/contacts/requirement-capture';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type { InboundChainContext, StepResult } from '../context';

const SUPPLY_SIDE = new Set(['Owner', 'Seller', 'Agent', 'Developer']);

export async function pausedRequirementCapture(
  ctx: InboundChainContext
): Promise<StepResult> {
  const { accountId, contactRecord, contentText } = ctx;
  if (!ctx.botPaused || !ctx.buyerRequirementMessage) return 'continue';
  const classification = (contactRecord as { classification?: string | null })
    .classification;
  if (classification && SUPPLY_SIDE.has(classification)) return 'continue';
  await captureStatedRequirement(
    supabaseAdmin(),
    accountId,
    contactRecord.id,
    contentText
  );
  return 'continue';
}
