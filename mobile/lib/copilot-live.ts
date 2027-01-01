import { appHrefForWebRoute } from './copilot';
import { tabBarTop } from './copilot-fab';

const TAB_PATHNAMES = new Set([
  '/',
  '/contacts',
  '/properties',
  '/calendar',
  '/more',
]);
const DOCK_EDGE_GAP = 16;
const DOCK_TAB_BAR_GAP = 12;
const TUCKED_CLEARANCE = 88;
const THREAD_TOOLS_ROW = 50;
export const LIVE_WAVE_HEIGHT = 28;
export const LIVE_WAVE_PANEL_HEIGHT = LIVE_WAVE_HEIGHT + 20;
const DOCK_RESERVE = LIVE_WAVE_PANEL_HEIGHT + 96;
const RESULT_MIN_HEIGHT = 200;
const RESULT_MAX_SHARE = 0.68;

export function liveDockBottom(pathname: string, insetBottom: number): number {
  return TAB_PATHNAMES.has(pathname)
    ? tabBarTop(insetBottom) + DOCK_TAB_BAR_GAP
    : insetBottom + DOCK_EDGE_GAP;
}

/** The small button the bar shrinks to on a screen opened from it. It sits
 *  above a composer or a Send button at the foot of that screen. */
export function liveTuckedBottom(
  pathname: string,
  insetBottom: number
): number {
  const bottom = liveDockBottom(pathname, insetBottom);
  if (TAB_PATHNAMES.has(pathname)) return bottom;
  return (
    bottom +
    TUCKED_CLEARANCE +
    (pathname.startsWith('/conversation/') ? THREAD_TOOLS_ROW : 0)
  );
}

export function liveResultMaxHeight(
  screenHeight: number,
  top: number,
  dockBottom: number
): number {
  return Math.max(
    RESULT_MIN_HEIGHT,
    Math.min(
      screenHeight * RESULT_MAX_SHARE,
      screenHeight - top - dockBottom - DOCK_RESERVE
    )
  );
}

export function liveAppHref(route: string | undefined): string | null {
  if (!route) return null;
  const direct = appHrefForWebRoute(route);
  if (direct) return direct;
  const [path, query] = route.split('?');
  if (path === '/pipelines' && query) {
    const dealId = new URLSearchParams(query).get('dealId');
    if (dealId) return `/(app)/deal/${encodeURIComponent(dealId)}`;
  }
  const workspace = path.match(/^\/deals\/([^/]+)$/)?.[1];
  if (workspace) return `/(app)/deal/${workspace}${query ? `?${query}` : ''}`;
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
