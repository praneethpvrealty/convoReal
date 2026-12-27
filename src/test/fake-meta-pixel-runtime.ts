type QueuedFbq = ((...args: unknown[]) => void) & {
  queue: IArguments[];
  callMethod?: (...args: unknown[]) => void;
  disablePushState?: boolean;
};

type PixelWindow = { fbq?: QueuedFbq; _fbq?: QueuedFbq };

let stopRuntime: (() => void) | null = null;

export function clearMetaRuntime(): void {
  stopRuntime?.();
  stopRuntime = null;
  const w = window as unknown as PixelWindow;
  delete w.fbq;
  delete w._fbq;
  document.head.innerHTML = '';
}

export function runMetaRuntime(): Record<string, string[]> {
  const fbq = (window as unknown as PixelWindow).fbq;
  if (!fbq) return {};
  stopRuntime?.();
  const received: Record<string, string[]> = {};
  const singleOnly = new Set<string>();
  const automaticOff = new Set<string>();
  const toEveryPixel = (event: string) => {
    for (const [pixelId, events] of Object.entries(received))
      if (!singleOnly.has(pixelId)) events.push(event);
  };
  const handle = (...args: unknown[]) => {
    const [command, first, second, third] = args as [
      string,
      string,
      unknown,
      string,
    ];
    if (command === 'init') {
      received[first] ??= [];
    } else if (command === 'set' && first === 'autoConfig') {
      if (second === false) automaticOff.add(third);
      else automaticOff.delete(third);
    } else if (command === 'set' && first === 'trackSingleOnly') {
      if (!(third in received)) return;
      if (second === true) singleOnly.add(third);
      else singleOnly.delete(third);
    } else if (command === 'track' || command === 'trackCustom') {
      toEveryPixel(first);
    } else if (command === 'trackSingle' || command === 'trackSingleCustom') {
      received[first]?.push(second as string);
    }
  };
  fbq.callMethod = handle;
  for (const call of fbq.queue.splice(0)) handle(...Array.from(call));

  let href = window.location.href;
  const onAddressChange = () => {
    if (window.location.href === href) return;
    href = window.location.href;
    toEveryPixel('PageView');
  };
  const onRestore = (event: Event) => {
    if ((event as PageTransitionEvent).persisted) toEveryPixel('PageView');
  };
  const onClick = (event: Event) => {
    if (!(event.target as Element | null)?.closest?.('button, a')) return;
    for (const [pixelId, events] of Object.entries(received))
      if (!automaticOff.has(pixelId)) events.push('SubscribedButtonClick');
  };
  const { pushState, replaceState } = window.history;
  const reportsAddressChanges = fbq.disablePushState !== true;
  if (reportsAddressChanges) {
    window.history.pushState = function (...args) {
      pushState.apply(this, args);
      onAddressChange();
    };
    window.history.replaceState = function (...args) {
      replaceState.apply(this, args);
      onAddressChange();
    };
    window.addEventListener('popstate', onAddressChange);
  }
  window.addEventListener('pageshow', onRestore);
  document.addEventListener('click', onClick, true);
  stopRuntime = () => {
    if (reportsAddressChanges) {
      window.history.pushState = pushState;
      window.history.replaceState = replaceState;
      window.removeEventListener('popstate', onAddressChange);
    }
    window.removeEventListener('pageshow', onRestore);
    document.removeEventListener('click', onClick, true);
  };
  return received;
}

export function goToAddress(path: string): void {
  window.history.pushState({}, '', path);
}

export function traverseToAddress(path: string): void {
  window.history.replaceState({}, '', path);
  window.dispatchEvent(new Event('popstate'));
}

export function restoreTabFromCache(): void {
  window.dispatchEvent(
    Object.assign(new Event('pageshow'), { persisted: true })
  );
}

export function clickAButton(): void {
  const button = document.createElement('button');
  document.body.appendChild(button);
  button.click();
  button.remove();
}
