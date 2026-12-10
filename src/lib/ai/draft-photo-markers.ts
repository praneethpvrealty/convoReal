import type { TypedSupabaseClient } from '@/lib/supabase/database';

type DB = TypedSupabaseClient;

export const DRAFT_PHOTO_MARKER_STALE_MS = 5 * 60 * 1000;
export const DRAFT_PHOTO_MARKER_POLL_MS = 1000;
export const DRAFT_PHOTO_MARKER_MAX_WAIT_MS = 2 * 60 * 1000;

export interface DraftPhotoMarkerArgs {
  sessionId: string;
  accountId: string;
  mediaId: string;
}

export interface DraftPhotoMarker {
  id: string;
  createdAt: string;
}

export async function markDraftPhotoUploading(
  db: DB,
  args: DraftPhotoMarkerArgs
): Promise<DraftPhotoMarker> {
  const { data, error } = await db
    .from('property_draft_photo_uploads')
    .insert({
      session_id: args.sessionId,
      account_id: args.accountId,
      media_id: args.mediaId,
    })
    .select('id, created_at')
    .single();
  if (error) throw error;
  return { id: data.id, createdAt: data.created_at };
}

export async function clearDraftPhotoUploading(
  db: DB,
  markerId: string,
  accountId: string
): Promise<void> {
  const { error } = await db
    .from('property_draft_photo_uploads')
    .delete()
    .eq('id', markerId)
    .eq('account_id', accountId);
  if (error) throw error;
}

export async function countDraftPhotosUploading(
  db: DB,
  sessionId: string,
  accountId: string,
  now: number
): Promise<number> {
  const { count, error } = await db
    .from('property_draft_photo_uploads')
    .select('id', { count: 'exact', head: true })
    .eq('session_id', sessionId)
    .eq('account_id', accountId)
    .gt(
      'created_at',
      new Date(now - DRAFT_PHOTO_MARKER_STALE_MS).toISOString()
    );
  if (error) throw error;
  return count ?? 0;
}

export const DRAFT_PHOTO_MARKER_LIST_LIMIT = 200;

export async function listEarlierDraftPhotosUploading(
  db: DB,
  sessionId: string,
  accountId: string,
  before: string,
  now: number
): Promise<string[]> {
  const { data, error } = await db
    .from('property_draft_photo_uploads')
    .select('id')
    .eq('session_id', sessionId)
    .eq('account_id', accountId)
    .lt('created_at', before)
    .gt('created_at', new Date(now - DRAFT_PHOTO_MARKER_STALE_MS).toISOString())
    .limit(DRAFT_PHOTO_MARKER_LIST_LIMIT);
  if (error) throw error;
  return (data ?? []).map((row) => row.id);
}

export interface WaitForDraftPhotoMarkersArgs {
  countUploading: () => Promise<number>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  deadline?: number;
}

export type DraftPhotoMarkerWait = 'clear' | 'waited' | 'timedOut';

export async function waitForDraftPhotoMarkers({
  countUploading,
  sleep,
  now,
  deadline = now() + DRAFT_PHOTO_MARKER_MAX_WAIT_MS,
}: WaitForDraftPhotoMarkersArgs): Promise<DraftPhotoMarkerWait> {
  let waited = false;
  for (;;) {
    if ((await countUploading()) === 0) return waited ? 'waited' : 'clear';
    if (now() >= deadline) return 'timedOut';
    waited = true;
    await sleep(DRAFT_PHOTO_MARKER_POLL_MS);
  }
}
