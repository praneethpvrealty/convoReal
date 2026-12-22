import type { LiveResult } from './protocol';

export interface LiveResultEntry {
  task: string;
  result: LiveResult;
}

export const LIVE_RESULT_HISTORY = 5;

export function rememberLiveResult(
  entries: readonly LiveResultEntry[],
  entry: LiveResultEntry
): LiveResultEntry[] {
  return [entry, ...entries].slice(0, LIVE_RESULT_HISTORY);
}

export function liveResultPosition(index: number, count: number): string {
  return `${index + 1} of ${count}`;
}
