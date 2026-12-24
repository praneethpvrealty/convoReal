import type { LiveResult } from './protocol';

export const LIVE_SHARE_MAX_LISTINGS = 60;
export const LIVE_SHARE_MAX_TITLE_CHARS = 120;

const RECORD_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The public pages a shared result links to, keyed by listing id. */
export interface LiveShareLinks {
  links: Record<string, string>;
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
  result: LiveResult,
  share: LiveShareLinks | null | undefined
): string {
  const lines: string[] = [`🏡 ${bold(result.title)}`];
  let linked = 0;
  for (const group of result.groups) {
    const items = group.items.flatMap((item) => {
      const url =
        item.ref?.entity === 'properties'
          ? share?.links[item.ref.id.toLowerCase()]
          : undefined;
      return url ? [{ ...item, url }] : [];
    });
    if (!items.length) continue;
    if (group.heading) lines.push('', bold(group.heading));
    for (const item of items) {
      linked += 1;
      lines.push('', `${linked}. ${bold(item.label)}`);
      if (item.subtitle) lines.push(item.subtitle);
      lines.push(item.url);
    }
  }
  if (!linked) return '';
  if (share?.allUrl && linked > 1) {
    lines.push('', `📸 All ${linked} with photos on one page:`, share.allUrl);
  }
  return lines.join('\n');
}

/**
 * The message a shared result goes out as. A result that lists listings is
 * written for the person receiving it: only the listings with a public page,
 * each with its link, and nothing else the card shows the member. It is empty
 * when no listing has a page, and then nothing may be shared.
 */
export function liveResultToShareText(
  result: LiveResult,
  share?: LiveShareLinks | null
): string {
  if (liveShareListingIds(result).length) {
    return listingMessage(result, share);
  }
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
  const { links, allUrl } = data as { links?: unknown; allUrl?: unknown };
  if (!links || typeof links !== 'object') return null;
  const entries = Object.entries(links as Record<string, unknown>).filter(
    (entry): entry is [string, string] =>
      RECORD_ID.test(entry[0]) &&
      typeof entry[1] === 'string' &&
      /^https:\/\//.test(entry[1])
  );
  return {
    links: Object.fromEntries(
      entries.map(([id, url]) => [id.toLowerCase(), url])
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
