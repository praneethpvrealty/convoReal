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

export function memberLinkPath(
  href: string,
  baseDomain: string
): string | null {
  try {
    const host = new URL(href).hostname.toLowerCase();
    const domain = baseDomain.toLowerCase();
    return host === domain || host.endsWith(`.${domain}`)
      ? `/api/inbox/open-link?url=${encodeURIComponent(href)}`
      : null;
  } catch {
    return null;
  }
}
