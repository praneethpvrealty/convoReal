import type { Tables, TypedSupabaseClient } from '@/lib/supabase/database';
import { DRAFT_PREVIEW_MAX_WAIT_MS } from '@/lib/ai/draft-preview-settle';

type DB = TypedSupabaseClient;

export type DraftPreviewDue = Tables<'property_draft_preview_dues'>;

export const DRAFT_PREVIEW_DUE_STALE_MS = 60 * 1000;
export const DRAFT_PREVIEW_DUE_QUIET_MS = 60 * 1000;
export const DRAFT_PREVIEW_SWEEP_LIMIT = 20;

export interface RecordDraftPreviewDueArgs {
  sessionId: string;
  accountId: string;
  conversationId: string;
  phoneNumberId: string;
  header: string;
  savedAt: string;
}

export async function recordDraftPreviewDue(
  db: DB,
  args: RecordDraftPreviewDueArgs
): Promise<void> {
  const { error } = await db.from('property_draft_preview_dues').upsert(
    {
      session_id: args.sessionId,
      account_id: args.accountId,
      conversation_id: args.conversationId,
      phone_number_id: args.phoneNumberId,
      header: args.header,
      saved_at: args.savedAt,
      heartbeat_at: new Date().toISOString(),
    },
    { onConflict: 'session_id' }
  );
  if (error) throw error;
}

export async function heartbeatDraftPreviewDue(
  db: DB,
  sessionId: string,
  accountId: string
): Promise<void> {
  const { error } = await db
    .from('property_draft_preview_dues')
    .update({ heartbeat_at: new Date().toISOString() })
    .eq('session_id', sessionId)
    .eq('account_id', accountId);
  if (error) throw error;
}

export async function clearDraftPreviewDue(
  db: DB,
  sessionId: string,
  accountId: string,
  savedAt: string
): Promise<void> {
  const { error } = await db
    .from('property_draft_preview_dues')
    .delete()
    .eq('session_id', sessionId)
    .eq('account_id', accountId)
    .lte('saved_at', savedAt);
  if (error) throw error;
}

export async function listStaleDraftPreviewDues(
  db: DB,
  now: number
): Promise<DraftPreviewDue[]> {
  const { data, error } = await db
    .from('property_draft_preview_dues')
    .select('*')
    .lt(
      'heartbeat_at',
      new Date(now - DRAFT_PREVIEW_DUE_STALE_MS).toISOString()
    )
    .order('heartbeat_at', { ascending: true })
    .limit(DRAFT_PREVIEW_SWEEP_LIMIT);
  if (error) throw error;
  return data ?? [];
}

export async function claimDraftPreviewDue(
  db: DB,
  due: Pick<DraftPreviewDue, 'id' | 'account_id' | 'heartbeat_at'>
): Promise<boolean> {
  const { data, error } = await db
    .from('property_draft_preview_dues')
    .delete()
    .eq('id', due.id)
    .eq('account_id', due.account_id)
    .eq('heartbeat_at', due.heartbeat_at)
    .select('id');
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

export async function deferDraftPreviewDue(
  db: DB,
  due: Pick<DraftPreviewDue, 'id' | 'account_id' | 'heartbeat_at'>
): Promise<void> {
  const { error } = await db
    .from('property_draft_preview_dues')
    .update({ heartbeat_at: new Date().toISOString() })
    .eq('id', due.id)
    .eq('account_id', due.account_id)
    .eq('heartbeat_at', due.heartbeat_at);
  if (error) throw error;
}

export async function dropDraftPreviewDue(
  db: DB,
  due: Pick<DraftPreviewDue, 'id' | 'account_id'>
): Promise<void> {
  const { error } = await db
    .from('property_draft_preview_dues')
    .delete()
    .eq('id', due.id)
    .eq('account_id', due.account_id);
  if (error) throw error;
}

export type OverdueDecision = 'drop' | 'wait' | 'send';

export function decideOverdueDraftPreview(args: {
  session: { updated_at: string; account_id: string } | null;
  dueAccountId: string;
  savedAt: string;
  leaseLive: boolean;
  expired: boolean;
  now: number;
}): OverdueDecision {
  const { session } = args;
  if (!session || session.account_id !== args.dueAccountId) return 'drop';
  if (args.expired) return 'drop';
  if (
    args.leaseLive &&
    args.now - new Date(args.savedAt).getTime() < DRAFT_PREVIEW_MAX_WAIT_MS
  )
    return 'wait';
  if (
    args.now - new Date(session.updated_at).getTime() <
    DRAFT_PREVIEW_DUE_QUIET_MS
  )
    return 'wait';
  return 'send';
}
