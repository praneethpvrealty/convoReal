export interface FailedUpload {
  name: string;
  reason: string;
}

export function documentTitleFromFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  const dot = base.lastIndexOf('.');
  const stem = (dot > 0 ? base.slice(0, dot) : base).trim();
  return stem || base.trim();
}

export function uploadFailureSummary(
  failed: readonly FailedUpload[],
  noun: 'photo' | 'document'
): string | null {
  if (failed.length === 0) return null;
  if (failed.length === 1) {
    return `Couldn't upload "${failed[0].name}": ${failed[0].reason}`;
  }
  const names = failed.map((f) => `"${f.name}"`);
  const shown =
    names.length > 3
      ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`
      : names.join(', ');
  return `Couldn't upload ${failed.length} ${noun}s: ${shown}`;
}

export const UPLOAD_RETRY_DELAYS_MS = [1000, 3000];

export const UPLOAD_CONNECTION_LOST =
  'your connection dropped, check your internet and try again';

const NETWORK_FAILURE =
  /network request failed|failed to fetch|fetch failed|networkerror|network error|load failed|internet connection appears to be offline|could not connect to the server|the network connection was lost|unable to resolve host|unknownhostexception/i;

export function isUploadNetworkFailure(err: unknown): boolean {
  if (typeof err === 'string') return NETWORK_FAILURE.test(err);
  if (!err || typeof err !== 'object') return false;
  const { name, message } = err as { name?: unknown; message?: unknown };
  if (name === 'AbortError') return false;
  return typeof message === 'string' && NETWORK_FAILURE.test(message);
}

export async function withUploadRetry<T>(
  run: () => Promise<T>,
  wait: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms)),
  delaysMs: readonly number[] = UPLOAD_RETRY_DELAYS_MS
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (e) {
      if (attempt >= delaysMs.length || !isUploadNetworkFailure(e)) throw e;
      await wait(delaysMs[attempt]);
    }
  }
}

export function uploadFailureReason(message: string): string {
  return isUploadNetworkFailure(message) ? UPLOAD_CONNECTION_LOST : message;
}
