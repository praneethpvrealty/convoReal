import { readStored, removeStored, writeStored } from '@/lib/safe-storage';
// ============================================================
// Sidebar favourites — localStorage owner.
//
// The key was renamed `crm_favorites` → `convoreal_favorites` when
// "CRM" was dropped from the product vocabulary. The old key holds
// real user data (every favourite a user has ever starred), so
// `readFavorites` migrates it on first read rather than orphaning it:
// old key is copied to the new one, then removed. Both call sites go
// through here so the migration can't run in one and not the other.
//
// LEGACY_KEY can be deleted once every active session has loaded the
// app at least once after this ships.
// ============================================================

const KEY = 'convoreal_favorites';
const LEGACY_KEY = 'crm_favorites';

export interface FavoriteItem {
  label: string;
  href: string;
  icon: string;
}

const HREF_BASE = 'https://favourites.invalid';

/**
 * A favourite's link is read back from localStorage and rendered as a
 * link target, so anything other than a path inside this app is
 * dropped: no scheme (`javascript:`), no other host (`//evil.example`,
 * `/\\evil.example`), no control characters. The path is returned
 * unchanged apart from being rebuilt behind a literal `/`, so a starred
 * page still compares equal to the page's own href.
 */
export function safeFavoriteHref(href: unknown): string | null {
  if (typeof href !== 'string') return null;
  if (!href.startsWith('/') || href.startsWith('//')) return null;
  if (/[\\\u0000-\u001f\u007f]/.test(href)) return null;
  try {
    if (new URL(href, HREF_BASE).origin !== HREF_BASE) return null;
  } catch {
    return null;
  }
  return `/${href.slice(1)}`;
}

function toFavoriteItem(value: unknown): FavoriteItem[] {
  if (!value || typeof value !== 'object') return [];
  const item = value as Record<string, unknown>;
  const href = safeFavoriteHref(item.href);
  if (!href || typeof item.label !== 'string') return [];
  return [
    {
      label: item.label,
      href,
      icon: typeof item.icon === 'string' ? item.icon : '',
    },
  ];
}

export function readFavorites(): FavoriteItem[] {
  if (typeof window === 'undefined') return [];

  let raw = readStored(KEY);
  if (raw === null) {
    raw = readStored(LEGACY_KEY);
    if (raw === null) return [];
    writeStored(KEY, raw);
    removeStored(LEGACY_KEY);
  }

  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.flatMap(toFavoriteItem) : [];
  } catch (err) {
    console.error('Failed to parse favorites', err);
    return [];
  }
}

export function writeFavorites(favorites: FavoriteItem[]): void {
  if (typeof window === 'undefined') return;
  writeStored(KEY, JSON.stringify(favorites));
}
