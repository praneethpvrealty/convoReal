import { supabaseAdmin } from '@/lib/supabase/admin';
import { decrypt } from '@/lib/whatsapp/encryption';
import { getSandboxSystemConfig } from '@/lib/system-settings';
import { isConversationLeaseLive } from '@/lib/ai/qualification-lease';
import {
  findPropertyDraftSessionById,
  isDraftSessionExpired,
} from '@/lib/ai/draft-sessions';
import {
  claimDraftPreviewDue,
  decideOverdueDraftPreview,
  deferDraftPreviewDue,
  dropDraftPreviewDue,
  listStaleDraftPreviewDues,
  recordDraftPreviewDue,
  type DraftPreviewDue,
} from '@/lib/ai/draft-preview-dues';
import { countDraftPhotosUploading } from '@/lib/ai/draft-photo-markers';
import { deliverPropertyDraftPreview } from '@/lib/ai/chatbot-engine';
import { recordSellerQuestion } from '@/lib/ai/seller-question-record';

export interface DraftPreviewSweepSummary {
  due: number;
  sent: number;
  waiting: number;
  dropped: number;
  failed: number;
}

async function resolveAccessToken(
  accountId: string,
  phoneNumberId: string
): Promise<string | null> {
  const { data: config, error } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('access_token')
    .eq('account_id', accountId)
    .eq('phone_number_id', phoneNumberId)
    .maybeSingle();
  if (error) throw error;
  if (config?.access_token) return decrypt(config.access_token);

  const sandbox = await getSandboxSystemConfig();
  if (
    sandbox.enabled &&
    sandbox.phone_number_id === phoneNumberId &&
    sandbox.access_token
  ) {
    return decrypt(sandbox.access_token);
  }
  return null;
}

async function resolveContactPhone(
  accountId: string,
  contactId: string
): Promise<string | null> {
  const { data, error } = await supabaseAdmin()
    .from('contacts')
    .select('phone')
    .eq('id', contactId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw error;
  return data?.phone ?? null;
}

async function recoverOne(
  due: DraftPreviewDue,
  now: number
): Promise<'sent' | 'waiting' | 'dropped'> {
  const db = supabaseAdmin();
  const { data: session, error } = await findPropertyDraftSessionById(
    db,
    due.session_id,
    due.account_id
  );
  if (error) throw error;

  const leaseLive =
    session !== null &&
    (await isConversationLeaseLive(due.account_id, due.conversation_id).catch(
      (err: unknown) => {
        console.error('[draft-preview-recovery] busy check failed:', err);
        return false;
      }
    ));
  const photosInFlight =
    session !== null &&
    !leaseLive &&
    (await countDraftPhotosUploading(
      db,
      due.session_id,
      due.account_id,
      now
    ).then(
      (uploading) => uploading > 0,
      (err: unknown) => {
        console.error('[draft-preview-recovery] photo check failed:', err);
        return false;
      }
    ));
  const decision = decideOverdueDraftPreview({
    session,
    dueAccountId: due.account_id,
    savedAt: due.saved_at,
    leaseLive: leaseLive || photosInFlight,
    expired: session !== null && isDraftSessionExpired(session, now),
    now,
  });
  if (decision === 'wait') return 'waiting';
  if (decision === 'drop' || !session) {
    await dropDraftPreviewDue(db, due);
    return 'dropped';
  }

  const [accessToken, to] = await Promise.all([
    resolveAccessToken(due.account_id, due.phone_number_id),
    resolveContactPhone(due.account_id, session.contact_id),
  ]);
  if (!accessToken || !to) {
    await dropDraftPreviewDue(db, due);
    return 'dropped';
  }

  if (!(await claimDraftPreviewDue(db, due))) return 'waiting';

  let draft: Awaited<ReturnType<typeof recordSellerQuestion>>;
  try {
    draft = await recordSellerQuestion(session);
  } catch (err) {
    await recordDraftPreviewDue(db, {
      sessionId: due.session_id,
      accountId: due.account_id,
      conversationId: due.conversation_id,
      phoneNumberId: due.phone_number_id,
      header: due.header,
      savedAt: due.saved_at,
    });
    throw err;
  }
  if (!draft) return 'dropped';

  await deliverPropertyDraftPreview(
    { ...session, draft_data: draft },
    due.header,
    due.phone_number_id,
    accessToken,
    to,
    due.conversation_id
  );
  return 'sent';
}

export async function sendOverdueDraftPreviews(
  now: number = Date.now()
): Promise<DraftPreviewSweepSummary> {
  const summary: DraftPreviewSweepSummary = {
    due: 0,
    sent: 0,
    waiting: 0,
    dropped: 0,
    failed: 0,
  };
  const dues = await listStaleDraftPreviewDues(supabaseAdmin(), now);
  summary.due = dues.length;
  for (const due of dues) {
    let outcome: 'sent' | 'waiting' | 'dropped' | 'failed';
    try {
      outcome = await recoverOne(due, now);
    } catch (err) {
      outcome = 'failed';
      console.error(
        '[draft-preview-recovery] overdue draft card failed:',
        due.session_id,
        err
      );
    }
    summary[outcome]++;
    if (outcome === 'waiting' || outcome === 'failed') {
      await deferDraftPreviewDue(supabaseAdmin(), due).catch((err: unknown) =>
        console.error('[draft-preview-recovery] defer failed:', err)
      );
    }
  }
  return summary;
}
