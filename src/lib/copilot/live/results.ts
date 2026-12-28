import { LIVE_TICKED_HEADING } from './people';
import type { LiveResult, LiveScreenGroup } from './protocol';
import { liveTickedPeople } from './ticks';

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

/** Changes kept results in place, such as who is ticked on one. */
export function editLiveResults(
  entries: readonly LiveResultEntry[],
  edit: (result: LiveResult, index: number) => LiveResult
): LiveResultEntry[] {
  return entries.map((entry, index) => {
    const result = edit(entry.result, index);
    return result === entry.result ? entry : { ...entry, result };
  });
}

export function liveResultPosition(index: number, count: number): string {
  return `${index + 1} of ${count}`;
}

export function liveScreenGroups(result: LiveResult): LiveScreenGroup[] {
  const groups: LiveScreenGroup[] = [];
  const about: LiveScreenGroup[] = result.about
    ? [
        {
          entity: result.about.entity,
          ids: [result.about.id],
          heading: 'What the card is about',
        },
      ]
    : [];
  if (result.broadcast || result.followUp) {
    const ids = liveTickedPeople(result).map((person) => person.id);
    if (ids.length) {
      groups.push({
        entity: 'contacts',
        ids,
        heading: LIVE_TICKED_HEADING,
        total: ids.length,
      });
    }
    return [...groups, ...about];
  }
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
