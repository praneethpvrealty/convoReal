import type { LiveResult } from './protocol';

export const LIVE_SHARE_MAX_LISTINGS = 60;
export const LIVE_SHARE_MAX_TITLE_CHARS = 120;

const RECORD_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A listing as a buyer may read it, never as the card words it. */
export interface LiveShareListing {
  url: string;
  title: string;
  facts: string;
}

/** The listings a shared result sends, keyed by listing id. */
export interface LiveShareLinks {
  listings: Record<string, LiveShareListing>;
  /** One page that opens every linked listing. */
  allUrl?: string | null;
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
  listings.forEach(({ title, facts, url }, index) => {
    lines.push('', `${index + 1}. ${bold(title)}`);
    if (facts) lines.push(facts);
    lines.push(url);
  });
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
  const { links, listings, allUrl } = data as {
    links?: unknown;
    listings?: unknown;
    allUrl?: unknown;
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
  };
}

export const LIVE_SHARE_NOT_ALLOWED =
  'Your access does not allow sharing listings. Ask an admin for agent access.';

/** What to tell the member when the link endpoint refuses or fails. */
export function liveShareFailure(status: number): string {
  return status === 403 ? LIVE_SHARE_NOT_ALLOWED : LIVE_SHARE_LINKS_FAILED;
}

export const LIVE_SHARE_NOTHING_PUBLIC =
  'None of these listings is on your showcase, so nothing was shared. Only published listings that are available or under contract can be sent.';

export const LIVE_SHARE_LINKS_FAILED =
  'Could not add the listing links, so nothing was shared. Try again.';
