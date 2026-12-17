import { captureStatedRequirement } from '@/lib/contacts/requirement-capture';
import { isOwnerContact } from '@/lib/owners/owner-reply';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type { InboundChainContext, StepResult } from '../context';

const NOT_BUYING = new Set(['Agent', 'Developer']);

export async function pausedRequirementCapture(
  ctx: InboundChainContext
): Promise<StepResult> {
  const { accountId, contactRecord, contentText } = ctx;
  if (!ctx.botPaused || !ctx.buyerRequirementMessage) return 'continue';
  const contact = contactRecord as {
    classification?: string | null;
    owner_digest_consent?: string | null;
    owner_digest_consent_requested_at?: string | null;
  };
  if (contact.classification && NOT_BUYING.has(contact.classification)) {
    return 'continue';
  }
  if (isOwnerContact(contact) && contact.classification !== 'Owner & Buyer') {
    return 'continue';
  }
  await captureStatedRequirement(
    supabaseAdmin(),
    accountId,
    contactRecord.id,
    contentText
  );
  return 'continue';
}
