export const DRAFT_PREVIEW_QUIET_MS = 6000;
export const DRAFT_PREVIEW_POLL_MS = 2000;
export const DRAFT_PREVIEW_QUIET_POLLS = 2;
export const DRAFT_PREVIEW_MAX_WAIT_MS = 10 * 60 * 1000;

const NEWER_WRITE_TOLERANCE_MS = 50;

export interface DraftSettleArgs<Row extends { updated_at: string }> {
  savedAt: string;
  readSession: () => Promise<Row | null>;
  isConversationBusy: () => Promise<boolean>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function waitForDraftToSettle<Row extends { updated_at: string }>({
  savedAt,
  readSession,
  isConversationBusy,
  sleep = defaultSleep,
  now = Date.now,
}: DraftSettleArgs<Row>): Promise<Row | null> {
  const ours = new Date(savedAt).getTime();
  const deadline = now() + DRAFT_PREVIEW_MAX_WAIT_MS;
  await sleep(DRAFT_PREVIEW_QUIET_MS);

  let quietPolls = 0;
  for (;;) {
    const session = await readSession();
    if (!session) return null;
    if (
      new Date(session.updated_at).getTime() >
      ours + NEWER_WRITE_TOLERANCE_MS
    )
      return null;
    if (now() >= deadline) return session;

    let busy = false;
    try {
      busy = await isConversationBusy();
    } catch (err) {
      console.error('[draft-preview-settle] busy check failed:', err);
    }
    quietPolls = busy ? 0 : quietPolls + 1;
    if (quietPolls >= DRAFT_PREVIEW_QUIET_POLLS) return session;
    await sleep(DRAFT_PREVIEW_POLL_MS);
  }
}
