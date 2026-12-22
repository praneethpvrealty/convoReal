type QueuedFbq = ((...args: unknown[]) => void) & {
  queue: IArguments[];
  callMethod?: (...args: unknown[]) => void;
};

type PixelWindow = { fbq?: QueuedFbq; _fbq?: QueuedFbq };

export function clearMetaRuntime(): void {
  const w = window as unknown as PixelWindow;
  delete w.fbq;
  delete w._fbq;
  document.head.innerHTML = '';
}

export function runMetaRuntime(): Record<string, string[]> {
  const fbq = (window as unknown as PixelWindow).fbq;
  if (!fbq) return {};
  const received: Record<string, string[]> = {};
  const handle = (...args: unknown[]) => {
    const [command, first, second] = args as [string, string, string];
    if (command === 'init') {
      received[first] ??= [];
    } else if (command === 'track' || command === 'trackCustom') {
      for (const events of Object.values(received)) events.push(first);
    } else if (command === 'trackSingle' || command === 'trackSingleCustom') {
      received[first]?.push(second);
    }
  };
  fbq.callMethod = handle;
  for (const call of fbq.queue.splice(0)) handle(...Array.from(call));
  return received;
}
