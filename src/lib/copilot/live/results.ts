import type { LiveResult, LiveScreenGroup } from './protocol';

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

export function liveScreenGroups(result: LiveResult): LiveScreenGroup[] {
  const groups: LiveScreenGroup[] = [];
  for (const group of result.groups) {
    const refs = group.items.flatMap((item) => (item.ref ? [item.ref] : []));
    const entity = refs[0]?.entity;
    if (!entity) continue;
    groups.push({
      entity,
      ids: refs.filter((ref) => ref.entity === entity).map((ref) => ref.id),
      ...(group.heading ? { heading: group.heading } : {}),
      ...(group.source ? { source: group.source } : {}),
      ...(group.total != null ? { total: group.total } : {}),
    });
  }
  return groups;
}
