export type MetaPixelEvent = 'CompleteRegistration';

export type ShowcasePixelEvent =
  | 'Search'
  | 'Lead'
  | 'ViewContent'
  | 'Contact'
  | 'CompleteRegistration'
  | 'FilterProperties'
  | 'ShareProperty';

type Fbq = ((...args: unknown[]) => void) & { disablePushState?: boolean };
type PixelWindow = Window & { fbq?: Fbq };

const LOADER_ID = 'meta-pixel-script';
const LOADER = `!function(f,b,e,v,n,t,s)
{if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];
s.parentNode.insertBefore(t,s)}(window, document,'script',
'https://connect.facebook.net/en_US/fbevents.js');`;

const CUSTOM_SHOWCASE_EVENTS: ReadonlySet<ShowcasePixelEvent> = new Set([
  'FilterProperties',
  'ShareProperty',
]);

const initialised = new Set<string>();
const started = new Set<string>();
let showcase: { pixelId: string; href: string; hrefs: Set<string> } | null =
  null;

function loadRuntime(w: PixelWindow): Fbq | null {
  if (!w.fbq && !document.getElementById(LOADER_ID)) {
    const script = document.createElement('script');
    script.id = LOADER_ID;
    script.textContent = LOADER;
    document.head.appendChild(script);
    const loaded = (window as PixelWindow).fbq;
    if (typeof loaded === 'function') loaded.disablePushState = true;
  }
  const fbq = w.fbq;
  return typeof fbq === 'function' && fbq.disablePushState === true
    ? fbq
    : null;
}

function initOnce(fbq: Fbq, pixelId: string): void {
  if (initialised.has(pixelId)) return;
  fbq('init', pixelId);
  fbq('set', 'trackSingleOnly', true, pixelId);
  initialised.add(pixelId);
}

function reportShowcasePage(): void {
  const fbq = (window as PixelWindow).fbq;
  if (!showcase || typeof fbq !== 'function') return;
  showcase.href = window.location.href;
  fbq('trackSingle', showcase.pixelId, 'PageView');
}

function onShowcaseTraversal(): void {
  const href = window.location.href;
  if (showcase && href !== showcase.href && showcase.hrefs.has(href))
    reportShowcasePage();
}

function onShowcaseRestore(event: PageTransitionEvent): void {
  if (event.persisted && showcase?.hrefs.has(window.location.href))
    reportShowcasePage();
}

export function parseMetaPixelId(
  raw: string | null | undefined
): string | null {
  const id = raw?.trim() ?? '';
  return /^\d{5,20}$/.test(id) ? id : null;
}

export function startMetaPixel(pixelId: string): void {
  if (typeof window === 'undefined' || started.has(pixelId)) return;
  const fbq = loadRuntime(window as PixelWindow);
  if (!fbq) return;
  fbq('set', 'autoConfig', false, pixelId);
  initOnce(fbq, pixelId);
  started.add(pixelId);
  fbq('trackSingle', pixelId, 'PageView');
}

export function trackMetaPixel(pixelId: string, event: MetaPixelEvent): void {
  if (typeof window === 'undefined' || !started.has(pixelId)) return;
  const fbq = (window as PixelWindow).fbq;
  if (typeof fbq === 'function') fbq('trackSingle', pixelId, event);
}

export function startShowcasePixel(rawPixelId: string): void {
  const pixelId = rawPixelId.trim();
  if (typeof window === 'undefined' || !pixelId) return;
  const fbq = loadRuntime(window as PixelWindow);
  if (!fbq) return;
  if (showcase && showcase.pixelId !== pixelId)
    stopShowcasePixel(showcase.pixelId);
  initOnce(fbq, pixelId);
  const href = window.location.href;
  showcase = { pixelId, href, hrefs: new Set([href]) };
  window.addEventListener('popstate', onShowcaseTraversal);
  window.addEventListener('pageshow', onShowcaseRestore);
  fbq('trackSingle', pixelId, 'PageView');
}

export function stopShowcasePixel(rawPixelId: string): void {
  if (typeof window === 'undefined' || showcase?.pixelId !== rawPixelId.trim())
    return;
  const { pixelId } = showcase;
  showcase = null;
  window.removeEventListener('popstate', onShowcaseTraversal);
  window.removeEventListener('pageshow', onShowcaseRestore);
  const fbq = (window as PixelWindow).fbq;
  if (typeof fbq === 'function') fbq('set', 'autoConfig', false, pixelId);
}

export function trackShowcasePageChange(): void {
  if (typeof window === 'undefined' || !showcase) return;
  const href = window.location.href;
  showcase.hrefs.add(href);
  if (href !== showcase.href) reportShowcasePage();
}

export function trackShowcasePixel(
  event: ShowcasePixelEvent,
  params?: Record<string, unknown>
): void {
  if (typeof window === 'undefined' || !showcase) return;
  const fbq = (window as PixelWindow).fbq;
  if (typeof fbq !== 'function') return;
  fbq(
    CUSTOM_SHOWCASE_EVENTS.has(event) ? 'trackSingleCustom' : 'trackSingle',
    showcase.pixelId,
    event,
    params
  );
}
