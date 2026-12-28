import * as Sentry from '@sentry/nextjs';
import { expect, it } from 'vitest';
import { sentryTraceHeaderCleaner } from './sanitize';

const SHARE_TOKEN = 'Synthetic-Share_Token'.padEnd(43, 'x');

it('cleans the trace name in the header the Sentry SDK uploads', async () => {
  const headers: object[] = [];
  Sentry.init({
    dsn: 'https://public@sentry.invalid/1',
    tracesSampleRate: 1,
    defaultIntegrations: false,
    integrations: [sentryTraceHeaderCleaner],
    transport: () => ({
      send: async ([header]: [object, ...unknown[]]) => {
        headers.push(header);
        return {};
      },
      flush: async () => true,
    }),
  });

  Sentry.startSpan(
    { name: `GET /deal/${SHARE_TOKEN}?search=lake` },
    () => undefined
  );
  await Sentry.flush(2000);
  await Sentry.close(2000);

  const traces = headers.flatMap((header) =>
    'trace' in header ? [header.trace] : []
  );
  expect(traces.length).toBeGreaterThan(0);
  traces.forEach((trace) => {
    expect(trace).toMatchObject({
      transaction: 'GET /deal/[token]',
      trace_id: expect.stringMatching(/^[\da-f]{32}$/),
    });
  });
});
