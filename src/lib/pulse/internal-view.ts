export const INTERNAL_VIEW_PARAM = 'internal';
export const INTERNAL_VIEW_STORAGE = 'showcase_internal_view';

export function markInternalView(url: string): string {
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}${INTERNAL_VIEW_PARAM}=1`;
}

export function isInternalView(search: string): boolean {
  return new URLSearchParams(search).get(INTERNAL_VIEW_PARAM) === '1';
}

export function memberLinkHref(href: string, baseDomain: string): string {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return href;
  }
  const domain = baseDomain.toLowerCase();
  const host = url.hostname.toLowerCase();
  if (host !== domain && !host.endsWith(`.${domain}`)) return href;
  url.searchParams.delete('v');
  url.searchParams.set(INTERNAL_VIEW_PARAM, '1');
  return url.toString();
}
