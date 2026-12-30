import type { LiveResult, LiveResultItem } from './protocol';

/** A group longer than this opens on demand, so the card stays quick. */
export const LIVE_GROUP_SHOWN = 40;

const people = (count: number) =>
  `${count} ${count === 1 ? 'person' : 'people'}`;

export function liveBroadcastTitle(count: number): string {
  return count ? `Broadcast to ${people(count)}` : 'Broadcast: nobody ticked';
}

export function liveFollowUpTitle(count: number): string {
  return count
    ? `Message ${people(count)} from your WhatsApp`
    : 'Personal WhatsApp: tick who to message';
}

export interface LiveTickedPerson {
  id: string;
  name: string;
  /** Read before their chat is opened. */
  warning?: string;
}

/** The people ticked on the card, in the order it lists them. */
export function liveTickedPeople(result: LiveResult): LiveTickedPerson[] {
  return result.groups.flatMap((group) =>
    group.items.flatMap((item) =>
      item.tick && item.ref
        ? [
            {
              id: item.ref.id,
              name: item.label,
              ...(item.warning ? { warning: item.warning } : {}),
            },
          ]
        : []
    )
  );
}

/** Edits rows; the title and the list sent follow who is ticked. */
export function editLiveRows(
  result: LiveResult,
  edit: (item: LiveResultItem, group: number) => LiveResultItem
): LiveResult {
  const next: LiveResult = {
    ...result,
    groups: result.groups.map((group, index) => ({
      ...group,
      items: group.items.map((item) => edit(item, index)),
    })),
  };
  const ids = liveTickedPeople(next).map((person) => person.id);
  if (next.broadcast) {
    next.title = liveBroadcastTitle(ids.length);
    next.broadcast = { ...next.broadcast, contactIds: ids };
  } else if (next.followUp) {
    next.title = liveFollowUpTitle(ids.length);
  }
  return next;
}

/** Ticks one person in or out; the title and the list sent follow. */
export function tickLivePerson(result: LiveResult, id: string): LiveResult {
  return editLiveRows(result, (item) =>
    item.tick != null && item.ref?.id === id
      ? { ...item, tick: !item.tick }
      : item
  );
}

export function tickLiveGroup(
  result: LiveResult,
  group: number,
  on: boolean
): LiveResult {
  return editLiveRows(result, (item, index) =>
    index === group && item.tick != null ? { ...item, tick: on } : item
  );
}

export const LIVE_SENT_LABEL = 'Sent from your WhatsApp';

export function markLivePersonSent(result: LiveResult, id: string): LiveResult {
  return editLiveRows(result, (item) =>
    item.tick != null && item.ref?.id === id
      ? { ...item, tick: undefined, subtitle: LIVE_SENT_LABEL }
      : item
  );
}
