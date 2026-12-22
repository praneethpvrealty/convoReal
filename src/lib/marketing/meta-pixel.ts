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
let showcasePixelId: string | null = null;

function loadRuntime(w: PixelWindow): Fbq | null {
  if (!w.fbq && !document.getElementById(LOADER_ID)) {
    const script = document.createElement('script');
    script.id = LOADER_ID;
    script.textContent = LOADER;
    document.head.appendChild(script);
  }
  return typeof w.fbq === 'function' ? w.fbq : null;
}

function initOnce(fbq: Fbq, pixelId: string): void {
  if (initialised.has(pixelId)) return;
  fbq('init', pixelId);
  initialised.add(pixelId);
}

export function parseMetaPixelId(
  raw: string | null | undefined
): string | null {
  const id = raw?.trim() ?? '';
  return /^\d{5,20}$/.test(id) ? id : null;
}

export function startMetaPixel(pixelId: string): void {
  if (typeof window === 'undefined' || started.has(pixelId)) return;
  const w = window as PixelWindow;
  if (w.fbq && w.fbq.disablePushState !== true) return;
  const fbq = loadRuntime(w);
  if (!fbq) return;
  fbq.disablePushState = true;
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
  initOnce(fbq, pixelId);
  showcasePixelId = pixelId;
  fbq('trackSingle', pixelId, 'PageView');
}

export function stopShowcasePixel(rawPixelId: string): void {
  if (showcasePixelId === rawPixelId.trim()) showcasePixelId = null;
}

export function trackShowcasePixel(
  event: ShowcasePixelEvent,
  params?: Record<string, unknown>
): void {
  if (typeof window === 'undefined' || !showcasePixelId) return;
  const fbq = (window as PixelWindow).fbq;
  if (typeof fbq !== 'function') return;
  fbq(
    CUSTOM_SHOWCASE_EVENTS.has(event) ? 'trackSingleCustom' : 'trackSingle',
    showcasePixelId,
    event,
    params
  );
}
