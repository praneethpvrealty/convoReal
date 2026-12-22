import { liveEntity } from './catalog';
import type { EntityReference } from '../entities';
import type { LiveScreenGroup } from './protocol';
import { LIVE_ID_LIMIT } from './records';

const MAX_SCREEN_GROUPS = 4;
const MAX_SOURCE_CHARS = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function line(value: unknown, max: number): string {
  return typeof value === 'string'
    ? value.replace(/\s+/g, ' ').trim().slice(0, max)
    : '';
}

export function readLiveScreen(raw: unknown): LiveScreenGroup[] {
  if (!Array.isArray(raw)) return [];
  const groups: LiveScreenGroup[] = [];
  for (const value of raw.slice(0, MAX_SCREEN_GROUPS)) {
    if (!value || typeof value !== 'object') continue;
    const group = value as Record<string, unknown>;
    const entity = liveEntity(group.entity);
    if (!entity || !Array.isArray(group.ids)) continue;
    const ids = [
      ...new Set(
        group.ids.filter(
          (id): id is string => typeof id === 'string' && UUID.test(id)
        )
      ),
    ].slice(0, LIVE_ID_LIMIT);
    if (!ids.length) continue;
    const heading = line(group.heading, 80);
    const source = line(group.source, MAX_SOURCE_CHARS);
    const total = Number(group.total);
    groups.push({
      entity: entity.key,
      ids,
      ...(heading ? { heading } : {}),
      ...(source ? { source } : {}),
      ...(Number.isInteger(total) && total > ids.length ? { total } : {}),
    });
  }
  return groups;
}

const POINTS_AT_SCREEN =
  /\b(?:first|second|third|fourth|fifth|last|top|1st|2nd|3rd|4th|5th|these|those|them|they|their|him|her|his|this\s+(?:one|person|contact|buyer|lead|listing|property|event)|that\s+(?:one|person|contact|buyer|lead|listing|property|event)|the\s+list|all\s+of|ones?|each|everyone|both)\b/i;

/** "Schedule a visit with the first one" names nobody without the list. */
export function pointsAtScreen(message: string): boolean {
  return POINTS_AT_SCREEN.test(message);
}

/** Rows picked on screen join what the message itself named, never replace it. */
export function mergeEntities(
  named: EntityReference[],
  picked: EntityReference[]
): EntityReference[] {
  return [
    ...named,
    ...picked.filter(
      (row) =>
        !named.some((entry) => entry.kind === row.kind && entry.id === row.id)
    ),
  ];
}
