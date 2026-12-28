import { DO_NOT_CONTACT_BLOCKED_MESSAGE } from '../../contacts/do-not-contact';
import type { LiveResult } from './protocol';

export const LIVE_SHARE_MAX_LISTINGS = 60;
/** A WhatsApp chat is opened by a web address that carries the whole
 *  message, so a long list names its first ones and links to the rest. */
export const LIVE_SHARE_CHAT_LISTINGS = 10;
/** The most listings one call to a contact's share-listings route takes. */
export const LIVE_SHARE_RECORD_BATCH = 25;
export const LIVE_SHARE_MAX_TITLE_CHARS = 120;

const RECORD_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A listing as a buyer may read it, never as the card words it. */
export interface LiveShareListing {
  url: string;
  title: string;
  facts: string;
}

/** Who a share is for: the greeting name (empty when the record has no real
 *  one) and the digits WhatsApp opens a chat with. */
export interface LiveShareRecipient {
  id: string;
  name: string;
  phone: string | null;
}

/** The listings a shared result sends, keyed by listing id. */
export interface LiveShareLinks {
  listings: Record<string, LiveShareListing>;
  /** One page that opens every linked listing. */
  allUrl?: string | null;
  recipient?: LiveShareRecipient | null;
  /** Buyers-only listings left out because the recipient is an agent. */
  withheld?: number;
}

export function readLiveShareContactId(raw: unknown): string | null {
  return typeof raw === 'string' && RECORD_ID.test(raw)
    ? raw.toLowerCase()
    : null;
}

export function readLiveShareListingIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const ids = raw.filter(
    (value): value is string =>
      typeof value === 'string' && RECORD_ID.test(value)
  );
  return [...new Set(ids.map((id) => id.toLowerCase()))].slice(
    0,
    LIVE_SHARE_MAX_LISTINGS
  );
}

const NAMES_PEOPLE = ['contacts', 'conversations', 'deals', 'events'];

/** Asked before a result that names people leaves the app; null when none. */
export function liveSharePeopleWarning(result: LiveResult): string | null {
  const count = result.groups
    .flatMap((group) => group.items)
    .filter(
      (item) => item.ref && NAMES_PEOPLE.includes(item.ref.entity)
    ).length;
  if (!count) return null;
  return `This list has ${count} client ${count === 1 ? 'record' : 'records'} with names and private details such as budget or lead status. Anyone you share it with can read and forward it.`;
}

export const LIVE_SHARE_ANYWAY = 'Share client details';
export const LIVE_SHARE_CANCEL = 'Do not share';

/** The listings in a result, in the order the card shows them. */
export function liveShareListingIds(result: LiveResult): string[] {
  return readLiveShareListingIds(
    result.groups.flatMap((group) =>
      group.items.flatMap((item) =>
        item.ref?.entity === 'properties' ? [item.ref.id] : []
      )
    )
  );
}

function bold(text: string): string {
  const clean = text.replace(/\*/g, '').replace(/\s+/g, ' ').trim();
  return clean ? `*${clean}*` : '';
}

function listingMessage(
  ids: string[],
  share: LiveShareLinks | null | undefined
): string {
  const listings = ids.flatMap((id) => share?.listings[id] ?? []);
  const count = listings.length;
  if (!count) return '';
  const lines = [
    `🏡 ${bold(count === 1 ? 'A listing for you' : `${count} listings for you`)}`,
  ];
  const { recipient } = share ?? {};
  if (recipient?.name) lines.unshift(`Hi ${recipient.name}!`, '');
  const named =
    recipient?.phone && share?.allUrl
      ? listings.slice(0, LIVE_SHARE_CHAT_LISTINGS)
      : listings;
  named.forEach(({ title, facts, url }, index) => {
    lines.push('', `${index + 1}. ${bold(title)}`);
    if (facts) lines.push(facts);
    lines.push(url);
  });
  if (named.length < count) {
    lines.push('', `…and ${count - named.length} more on the page below.`);
  }
  if (share?.allUrl && count > 1) {
    lines.push('', `📸 All ${count} with photos on one page:`, share.allUrl);
  }
  return lines.join('\n');
}

/**
 * The message a shared result goes out as. A result that lists listings is
 * written for the person receiving it: only the listings with a public page,
 * worded by the server for a buyer. The card's own title, headings and rows
 * can name a client or say what they did, so none of them is used. It is
 * empty when no listing has a page, and then nothing may be shared.
 */
export function liveResultToShareText(
  result: LiveResult,
  share?: LiveShareLinks | null
): string {
  const ids = liveShareListingIds(result);
  if (ids.length) return listingMessage(ids, share);
  const lines: string[] = [bold(result.title)];
  if (result.text) lines.push('', result.text);
  if (result.broadcast) lines.push('', `Draft: ${result.broadcast.message}`);
  for (const group of result.groups) {
    if (group.heading) lines.push('', bold(group.heading));
    for (const item of group.items) {
      lines.push(
        `• ${item.label}${item.subtitle ? ` — ${item.subtitle}` : ''}`
      );
    }
    if (group.total != null && group.total > group.items.length) {
      lines.push(`…and ${group.total - group.items.length} more`);
    }
  }
  if (result.notes.length) lines.push('', ...result.notes);
  return lines.join('\n');
}

/** Reads the link endpoint's answer; anything else is no links at all. */
export function readLiveShareLinks(raw: unknown): LiveShareLinks | null {
  const data = (raw as { data?: unknown } | null)?.data;
  if (!data || typeof data !== 'object') return null;
  const { links, listings, allUrl, recipient, withheld } = data as {
    links?: unknown;
    listings?: unknown;
    allUrl?: unknown;
    recipient?: unknown;
    withheld?: unknown;
  };
  if (!links || typeof links !== 'object') return null;
  if (!listings || typeof listings !== 'object') return null;
  const texts = listings as Record<
    string,
    { title?: unknown; facts?: unknown } | null
  >;
  return {
    listings: Object.fromEntries(
      Object.entries(links as Record<string, unknown>).flatMap(([id, url]) => {
        const title = texts[id]?.title;
        const facts = texts[id]?.facts;
        return RECORD_ID.test(id) &&
          typeof url === 'string' &&
          /^https:\/\//.test(url) &&
          typeof title === 'string' &&
          title.trim()
          ? [
              [
                id.toLowerCase(),
                { url, title, facts: typeof facts === 'string' ? facts : '' },
              ],
            ]
          : [];
      })
    ),
    allUrl:
      typeof allUrl === 'string' && /^https:\/\//.test(allUrl) ? allUrl : null,
    recipient: readRecipient(recipient),
    withheld: typeof withheld === 'number' && withheld > 0 ? withheld : 0,
  };
}

function readRecipient(raw: unknown): LiveShareRecipient | null {
  if (!raw || typeof raw !== 'object') return null;
  const { id, name, phone } = raw as Record<string, unknown>;
  const contactId = readLiveShareContactId(id);
  if (!contactId) return null;
  return {
    id: contactId,
    name: typeof name === 'string' ? name.trim() : '',
    phone: typeof phone === 'string' && /^\d{8,15}$/.test(phone) ? phone : null,
  };
}

/** The recipient's own WhatsApp chat with the message written in it. */
export function liveShareChatUrl(
  share: LiveShareLinks | null | undefined,
  message: string
): string | null {
  const phone = share?.recipient?.phone;
  return phone
    ? `https://wa.me/${phone}?text=${encodeURIComponent(message)}`
    : null;
}

/** The listings that went out, in the batches their record is written in. */
export function liveShareRecordBatches(share: LiveShareLinks): string[][] {
  const ids = Object.keys(share.listings);
  const batches: string[][] = [];
  for (let at = 0; at < ids.length; at += LIVE_SHARE_RECORD_BATCH) {
    batches.push(ids.slice(at, at + LIVE_SHARE_RECORD_BATCH));
  }
  return batches;
}

export const LIVE_SHARE_NOT_ALLOWED =
  'Your access does not allow sharing listings. Ask an admin for agent access.';

export const LIVE_SHARE_CONTACT_GONE =
  'That contact is no longer in your contacts. Choose someone else.';

/** What to tell the member when the link endpoint refuses or fails. */
export function liveShareFailure(status: number): string {
  if (status === 403) return LIVE_SHARE_NOT_ALLOWED;
  if (status === 404) return LIVE_SHARE_CONTACT_GONE;
  if (status === 409) return DO_NOT_CONTACT_BLOCKED_MESSAGE;
  return LIVE_SHARE_LINKS_FAILED;
}

export const LIVE_SHARE_NOTHING_PUBLIC =
  'None of these listings is on your showcase, so nothing was shared. Only published listings that are available or under contract can be sent.';

export const LIVE_SHARE_BUYERS_ONLY =
  'These listings are for buyers only and this contact is an agent, so nothing was shared.';

/** Why a result with listings has no message to send. */
export function liveShareNothing(
  share: LiveShareLinks | null | undefined
): string {
  return share?.withheld ? LIVE_SHARE_BUYERS_ONLY : LIVE_SHARE_NOTHING_PUBLIC;
}

export const LIVE_SHARE_WHO = 'Who is this for?';
export const LIVE_SHARE_WHO_HINT =
  'They get their own link. Pulse then shows when they open it and how long they look at each listing.';
export const LIVE_SHARE_SKIP = 'Share without choosing a person';

export const LIVE_SHARE_NOT_RECORDED =
  'The message is ready, but it could not be added to this contact’s history.';

/** What the bar says once a share for a person has been handed over. */
export function liveShareReady(share: LiveShareLinks): string {
  const who = share.recipient?.name || 'them';
  const left = share.withheld
    ? ` Left out ${share.withheld} buyers-only ${share.withheld === 1 ? 'listing' : 'listings'}, as this contact is an agent.`
    : '';
  return `Ready for ${who}. Track it in Pulse → Shared links.${left}`;
}

export const LIVE_SHARE_LINKS_FAILED =
  'Could not add the listing links, so nothing was shared. Try again.';
