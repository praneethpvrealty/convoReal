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
