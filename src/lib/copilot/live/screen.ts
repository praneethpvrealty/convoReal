import { liveEntity } from './catalog';
import type { EntityReference } from '../entities';
import type { LivePicked, LiveScreenGroup } from './protocol';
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

export function readLivePicked(raw: unknown): LivePicked | null {
  if (!raw || typeof raw !== 'object') return null;
  const picked = raw as Record<string, unknown>;
  const entity = liveEntity(picked.entity);
  return entity && typeof picked.id === 'string' && UUID.test(picked.id)
    ? { entity: entity.key, id: picked.id }
    : null;
}

const ROW =
  '(?:ones?|people|person|contacts?|buyers?|sellers?|owners?|leads?|listings?|propert(?:y|ies)|events?|deals?|tasks?)';
const COUNT = '(?:two|three|four|five|six|seven|eight|nine|ten|\\d+)';
const POINTS_AT_SCREEN = new RegExp(
  [
    '\\b(?:these|those|them)\\b',
    `\\b(?:this|that)\\s+${ROW}\\b`,
    '\\bthe\\s+list\\b',
    `\\bthe\\s+(?:first|second|third|fourth|fifth|last|top|1st|2nd|3rd|4th|5th)\\s+(?:${ROW}\\b|${COUNT}\\b(?!\\s+(?:minute|hour|day|week|month|year)))`,
    '\\bthe\\s+(?:first|second|third|fourth|fifth|last)\\s*(?:$|[.,?!])',
  ].join('|'),
  'i'
);

/**
 * "Schedule a visit with the first one" names nobody without the list. Words
 * an ordinary instruction also uses ("his budget", "the last week") do not
 * count: that instruction must reach the Helper without a model call.
 */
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
