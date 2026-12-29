import { countPeople } from '../../broadcasts/audience-warnings';
import {
  LIVE_LEFT_HEADING,
  LIVE_LIMITED_HEADING,
  livePeopleGroups,
  sortLivePeople,
  type LiveAudience,
  type LivePerson,
} from './people';
import type { LiveUnreached } from './people-query';
import type { LiveFollowUp, LiveResult } from './protocol';
import { liveFollowUpTitle } from './ticks';

export const LIVE_NOBODY_TITLE = 'Nobody to message';
export const LIVE_FOLLOW_UP_NOTE =
  'Nothing has been sent. Each chat opens in your own WhatsApp with the message written, and you press send there.';
export const LIVE_FOLLOW_UP_LIMIT_NOTE =
  'People your business number is still retrying get no chat, so nobody gets the message twice.';
export const LIVE_FOLLOW_UP_RETRY = 'Open the broadcast to retry';
export const LIVE_FOLLOW_UP_NO_LINK =
  'No listing link is added, because I could not tell which listing it was about. Ask again and name the listing to add one.';

export function nobodyUnreachedText(
  missed: Pick<LiveUnreached, 'name' | 'followedUp'>
): string {
  return missed.followedUp
    ? `Everyone “${missed.name}” did not reach has already been messaged from a personal WhatsApp.`
    : `No message of “${missed.name}” failed.`;
}

/**
 * The people a broadcast did not reach, sorted into who can be messaged from
 * the member's own WhatsApp, with the reason on every row. The Helper's card
 * and the broadcast's own screen show the same list.
 */
export function buildUnreachedResult({
  missed,
  people,
  message,
  listing,
  audience,
  asked = '',
  noLinkNote,
  retryHref,
}: {
  missed: LiveUnreached;
  people: LivePerson[];
  message: string;
  listing?: LiveFollowUp['listing'];
  audience: LiveAudience | null;
  /** What the member said, which can name someone on the list. */
  asked?: string;
  noLinkNote: string;
  retryHref?: string;
}): LiveResult {
  const bulk = new Set(
    people.flatMap((person) => (person.bulkOnly ? [person.id] : []))
  );
  const sorted = sortLivePeople({
    people,
    sources: new Map(
      missed.people.map(({ contactId, ...source }) => [
        contactId,
        bulk.has(contactId)
          ? {
              ...source,
              strength: 'weak' as const,
              reason: `${source.reason} · known only from a bulk portal import`,
            }
          : source,
      ])
    ),
    audience,
    message: asked,
    engaged: true,
  });
  const failed = missed.people.length + missed.followedUp;
  const offered =
    sorted.ticked.length + sorted.unticked.length + sorted.limited.length > 0;
  const groups = livePeopleGroups(sorted);
  const retry =
    groups.find(({ heading }) => heading === LIVE_LIMITED_HEADING) ??
    groups.find(({ heading }) => heading === LIVE_LEFT_HEADING);
  if (retry && retryHref) {
    retry.seeAll = {
      navigateTo: retryHref,
      label: LIVE_FOLLOW_UP_RETRY,
    };
  }
  const limited = missed.people.some(({ blocked }) => blocked === 'limit');
  return {
    title: liveFollowUpTitle(sorted.ticked.length),
    summary: [
      sorted.limited.length
        ? `${countPeople(sorted.limited.length)} ${sorted.limited.length === 1 ? 'is' : 'are'} under WhatsApp’s marketing limit. Tick only those expecting to hear from you, or retry from the business number once the limit ends.`
        : '',
      `“${missed.name}” did not reach ${failed} of ${Math.max(missed.total, failed)}.`,
      missed.followedUp ? `${missed.followedUp} already messaged.` : '',
      sorted.leftOut,
    ]
      .filter(Boolean)
      .join(' '),
    groups,
    about: { entity: 'broadcasts', id: missed.id },
    notes: [
      ...(offered ? [LIVE_FOLLOW_UP_NOTE] : []),
      ...(offered && !listing ? [noLinkNote] : []),
      ...(limited ? [LIVE_FOLLOW_UP_LIMIT_NOTE] : []),
    ],
    ...(offered
      ? {
          followUp: {
            broadcastId: missed.id,
            name: missed.name,
            message,
            ...(listing ? { listing } : {}),
          },
        }
      : {}),
  };
}
