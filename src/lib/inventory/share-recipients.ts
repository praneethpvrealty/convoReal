export const DEFAULT_SHARE_RECIPIENT_COUNT = 8;

interface RecipientFields {
  id: string;
  name?: string | null;
  phone?: string | null;
  last_contacted_at?: string | null;
}

function contactedAt(contact: RecipientFields): number {
  const time = contact.last_contacted_at
    ? Date.parse(contact.last_contacted_at)
    : NaN;
  return Number.isNaN(time) ? 0 : time;
}

export function hasRealName(contact: {
  name?: string | null;
  phone?: string | null;
}): boolean {
  const name = contact.name?.trim();
  if (!name) return false;
  if (!/^[\d\s+\-().]+$/.test(name)) return true;
  const nameDigits = name.replace(/\D/g, '');
  const phoneDigits = (contact.phone ?? '').replace(/\D/g, '');
  if (nameDigits.length < 7 || !phoneDigits) return true;
  if (nameDigits === phoneDigits) return false;
  return !(
    nameDigits.length >= 8 &&
    phoneDigits.length >= 8 &&
    nameDigits.slice(-8) === phoneDigits.slice(-8)
  );
}

export function defaultShareRecipients<T extends RecipientFields>(
  contacts: T[],
  limit: number = DEFAULT_SHARE_RECIPIENT_COUNT
): T[] {
  return [...contacts]
    .sort((a, b) => {
      const byContact = contactedAt(b) - contactedAt(a);
      if (byContact !== 0) return byContact;
      const byName = Number(hasRealName(b)) - Number(hasRealName(a));
      if (byName !== 0) return byName;
      return (a.name ?? '').localeCompare(b.name ?? '');
    })
    .slice(0, limit);
}

export const BROADCAST_SUGGESTION_COUNT = 20;

interface RankedRecipient {
  contact: { phone?: string | null; classification?: string | null };
  score: number;
  sharedAt?: string | null;
}

export function broadcastSuggestions<T extends RankedRecipient>(
  ranked: T[],
  limit: number = BROADCAST_SUGGESTION_COUNT
): T[] {
  const buyers = ranked.filter(
    (row) =>
      row.score > 0 &&
      row.contact.classification !== 'Agent' &&
      Boolean(row.contact.phone?.trim())
  );
  return [
    ...buyers.filter((row) => !row.sharedAt),
    ...buyers.filter((row) => row.sharedAt),
  ].slice(0, limit);
}

export const SUGGESTION_LISTING_LIMIT = 10;

export function mergeListingSuggestions<
  T extends RankedRecipient & { contact: { id: string } },
>(perListing: T[][], excludeIds: Iterable<string> = []): T[] {
  const excluded = new Set(excludeIds);
  const best = new Map<string, T>();
  for (const ranked of perListing) {
    for (const row of broadcastSuggestions(ranked)) {
      if (excluded.has(row.contact.id)) continue;
      const kept = best.get(row.contact.id);
      if (!kept || row.score > kept.score) {
        best.set(row.contact.id, { ...row, sharedAt: null });
      }
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score);
}

export function scoreForListing<
  T extends RankedRecipient & { contact: { id: string } },
>(
  rows: T[],
  listingRanked: (RankedRecipient & { contact: { id: string } })[]
): T[] {
  const own = new Map(listingRanked.map((row) => [row.contact.id, row]));
  return rows
    .map((row) => {
      const mine = own.get(row.contact.id);
      return {
        ...row,
        score: mine?.score ?? 0,
        sharedAt: mine?.sharedAt ?? null,
      };
    })
    .sort((a, b) => b.score - a.score);
}
