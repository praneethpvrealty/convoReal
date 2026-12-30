import { LIVE_TICKED_HEADING } from './people';
import type { LiveResult, LiveScreenGroup } from './protocol';
import { liveTickedPeople } from './ticks';

export interface LiveResultEntry {
  /** Set by the server when it keeps the result. */
  id?: string;
  at?: string;
  task: string;
  result: LiveResult;
}

export const LIVE_RESULT_HISTORY = 5;
export const LIVE_HISTORY_PATH = '/api/copilot/live/history';
/** The query holding customer names from past results. It is never written
 *  to the device. */
export const LIVE_HISTORY_QUERY = 'copilot-live-history';
export const LIVE_HISTORY_EMPTY = 'No results yet';
export const LIVE_HISTORY_EMPTY_HINT =
  'Ask the Helper for something and the answer stays here. The last 5 are kept for 30 days, and only you can see them.';
export const LIVE_HISTORY_LOADING = 'Loading earlier results';
export const LIVE_HISTORY_FAILED = 'Couldn’t load earlier results';
export const LIVE_HISTORY_CLEAR = 'Clear history';
export const LIVE_HISTORY_CLEAR_ASK =
  'This deletes your saved Helper results on every device.';
export const LIVE_HISTORY_CLEAR_FAILED =
  'The history could not be cleared. Try again.';

/** This session's results win over the saved copy of the same one. */
export function mergeLiveResults(
  session: readonly LiveResultEntry[],
  saved: readonly LiveResultEntry[]
): LiveResultEntry[] {
  const held = new Set(session.map(({ id }) => id));
  const time = ({ at }: LiveResultEntry) => (at ? Date.parse(at) : Infinity);
  return [...session, ...saved.filter(({ id }) => !held.has(id))]
    .sort((a, b) => (time(a) === time(b) ? 0 : time(b) - time(a)))
    .slice(0, LIVE_RESULT_HISTORY);
}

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
