import { AsyncLocalStorage } from 'node:async_hooks';

export const DRAFT_PHOTO_MAX_PARALLEL = 6;
export const DRAFT_PHOTO_PROGRESS_EVERY = 10;

interface SessionQueue {
  pending: number;
  attached: number;
  tail: Promise<void>;
}

export interface DraftPhotoJob<T> {
  upload: () => Promise<T>;
  append: (uploaded: T) => Promise<void>;
  onError: (err: unknown) => Promise<void>;
  onSettled?: () => Promise<void>;
}

const queues = new Map<string, SessionQueue>();
const waiting: (() => void)[] = [];
const collectors = new AsyncLocalStorage<Promise<void>[]>();
let running = 0;

async function withSlot<T>(task: () => Promise<T>): Promise<T> {
  if (running >= DRAFT_PHOTO_MAX_PARALLEL) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    running++;
  }
  try {
    return await task();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

export function queueDraftPhoto<T>(
  sessionId: string,
  { upload, append, onError, onSettled }: DraftPhotoJob<T>
): void {
  const queue = queues.get(sessionId) ?? {
    pending: 0,
    attached: 0,
    tail: Promise.resolve(),
  };
  queues.set(sessionId, queue);
  queue.pending++;

  const uploaded = withSlot(upload);
  uploaded.catch(() => undefined);

  queue.tail = queue.tail.then(async () => {
    try {
      await append(await uploaded);
    } catch (err) {
      try {
        await onError(err);
      } catch (reportErr) {
        console.error(
          '[draft-photo-uploads] reporting a failed photo failed:',
          reportErr
        );
      }
    } finally {
      try {
        await onSettled?.();
      } catch (settleErr) {
        console.error(
          '[draft-photo-uploads] settling a photo failed:',
          settleErr
        );
      }
      queue.pending--;
      if (queue.pending === 0 && queues.get(sessionId) === queue) {
        queues.delete(sessionId);
      }
    }
  });
  collectors.getStore()?.push(queue.tail);
}

export async function collectDraftPhotos<T>(
  work: () => Promise<T>,
  onPhotos: (photos: Promise<void>) => void
): Promise<T> {
  const jobs: Promise<void>[] = [];
  try {
    return await collectors.run(jobs, work);
  } finally {
    onPhotos(Promise.all(jobs).then(() => undefined));
  }
}

export interface DraftPhotoProgress {
  attached: number;
  total: number;
}

export function draftPhotoProgress(
  sessionId: string
): DraftPhotoProgress | null {
  const queue = queues.get(sessionId);
  if (!queue) return null;
  const attached = ++queue.attached;
  const stillUploading = queue.pending - 1;
  if (stillUploading <= 0) return null;
  if (attached % DRAFT_PHOTO_PROGRESS_EVERY !== 0) return null;
  return { attached, total: attached + stillUploading };
}

export function pendingDraftPhotos(sessionId: string): number {
  return queues.get(sessionId)?.pending ?? 0;
}

export async function draftPhotosSettled(
  sessionId: string,
  maxWaitMs?: number
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expired = false;
  const deadline =
    maxWaitMs === undefined
      ? null
      : new Promise<void>((resolve) => {
          timer = setTimeout(() => {
            expired = true;
            resolve();
          }, maxWaitMs);
        });
  try {
    while (!expired) {
      const queue = queues.get(sessionId);
      if (!queue) return;
      await (deadline ? Promise.race([queue.tail, deadline]) : queue.tail);
    }
  } finally {
    clearTimeout(timer);
  }
}
