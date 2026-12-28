interface TraceHeader {
  transaction?: string;
}

interface TraceHeaderClient {
  on(hook: 'createDsc', callback: (header: TraceHeader) => void): unknown;
}

export function traceHeaderCleaner(clean: (name: string) => string) {
  return {
    name: 'TraceHeaderCleaner',
    setup(client: TraceHeaderClient): void {
      client.on('createDsc', (header) => {
        if (header.transaction) header.transaction = clean(header.transaction);
      });
    },
  };
}
