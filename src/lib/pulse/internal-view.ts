export const INTERNAL_VIEW_PARAM = 'internal';
export const MEMBER_VIEW_PARAM = 'member';
export const INTERNAL_VIEW_STORAGE = 'showcase_internal_view';

export function markInternalView(url: string): string {
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}${INTERNAL_VIEW_PARAM}=1`;
}

export function isInternalView(search: string): boolean {
  return new URLSearchParams(search).get(INTERNAL_VIEW_PARAM) === '1';
}

export function internalHistoryState(): Record<string, true> {
  return window.history.state?.[INTERNAL_VIEW_STORAGE] === true
    ? { [INTERNAL_VIEW_STORAGE]: true }
    : {};
}

export function memberLinkPath(
  href: string,
  baseDomain: string
): string | null {
  try {
    const { hostname, port } = new URL(href);
    const domain = baseDomain.toLowerCase();
    const label = hostname.endsWith(`.${domain}`)
      ? hostname.slice(0, -domain.length - 1)
      : null;
    const own =
      hostname === domain || (label !== null && /^[a-z0-9-]+$/.test(label));
    return own && !port
      ? `/api/inbox/open-link?url=${encodeURIComponent(href)}`
      : null;
  } catch {
    return null;
  }
}
