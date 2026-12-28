import * as Sentry from '@sentry/nextjs';
import { expect, it } from 'vitest';
import { sentryTraceHeaderCleaner } from './sanitize';

const SHARE_TOKEN = 'Synthetic-Share_Token'.padEnd(43, 'x');

it('cleans the trace name in the header the Sentry SDK uploads', async () => {
  const headers: Array<{ trace?: { transaction?: string; trace_id?: string } }> =
    [];
  Sentry.init({
    dsn: 'https://public@sentry.invalid/1',
    tracesSampleRate: 1,
    defaultIntegrations: false,
    integrations: [sentryTraceHeaderCleaner],
    transport: () => ({
      send: async ([header]) => {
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

  const traces = headers.flatMap(({ trace }) => (trace ? [trace] : []));
  expect(traces.length).toBeGreaterThan(0);
  traces.forEach((trace) => {
    expect(trace.transaction).toBe('GET /deal/[token]');
    expect(trace.trace_id).toMatch(/^[\da-f]{32}$/);
  });
});
