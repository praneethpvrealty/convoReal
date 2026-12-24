import { appHrefForWebRoute } from './copilot';

export function liveAppHref(route: string | undefined): string | null {
  if (!route) return null;
  const direct = appHrefForWebRoute(route);
  if (direct) return direct;
  const [path, query] = route.split('?');
  if (path === '/pipelines' && query) {
    const dealId = new URLSearchParams(query).get('dealId');
    if (dealId) return `/(app)/deal/${encodeURIComponent(dealId)}`;
  }
  return appHrefForWebRoute(path);
}

export function meteringLevel(decibels: number | null | undefined): number {
  if (typeof decibels !== 'number' || !Number.isFinite(decibels)) return 0;
  return Math.min(1, Math.pow(10, Math.min(decibels, 0) / 20));
}

/** Where the scroll mark of a text box sits; null when everything fits. */
export function scrollMark(
  view: number,
  content: number,
  offset: number
): { height: number; top: number } | null {
  if (view <= 0 || content <= view + 4) return null;
  const height = Math.max(18, (view * view) / content);
  const travelled = Math.min(1, Math.max(0, offset / (content - view)));
  return { height, top: travelled * (view - height) };
}
