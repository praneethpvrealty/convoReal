export type MetaPixelEvent = 'CompleteRegistration';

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

const started = new Set<string>();

export function parseMetaPixelId(
  raw: string | null | undefined
): string | null {
  const id = raw?.trim() ?? '';
  return /^\d{5,20}$/.test(id) ? id : null;
}

export function startMetaPixel(pixelId: string): void {
  if (typeof window === 'undefined' || started.has(pixelId)) return;
  const w = window as PixelWindow;
  if (!w.fbq && !document.getElementById(LOADER_ID)) {
    const script = document.createElement('script');
    script.id = LOADER_ID;
    script.textContent = LOADER;
    document.head.appendChild(script);
  }
  const fbq = w.fbq;
  if (typeof fbq !== 'function') return;
  fbq.disablePushState = true;
  fbq('set', 'autoConfig', false, pixelId);
  fbq('init', pixelId);
  started.add(pixelId);
  fbq('trackSingle', pixelId, 'PageView');
}

export function trackMetaPixel(pixelId: string, event: MetaPixelEvent): void {
  if (typeof window === 'undefined' || !started.has(pixelId)) return;
  const fbq = (window as PixelWindow).fbq;
  if (typeof fbq === 'function') fbq('trackSingle', pixelId, event);
}
