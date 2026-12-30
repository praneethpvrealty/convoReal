import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  sanitizeSentryEvent,
  sanitizeSentrySpan,
  sentryDataCollection,
  sentryTraceHeaderCleaner,
} from './sanitize';

const { init } = vi.hoisted(() => ({ init: vi.fn() }));

vi.mock('@sentry/nextjs', () => ({
  init,
  captureRouterTransitionStart: vi.fn(),
}));

describe('web Sentry setup', () => {
  beforeEach(() => {
    init.mockClear();
  });

  it.each([
    ['server', () => import('../../../sentry.server.config')],
    ['edge', () => import('../../../sentry.edge.config')],
    ['browser', () => import('../../instrumentation-client')],
  ])('cleans errors and spans in the %s runtime', async (_runtime, load) => {
    await load();

    expect(init).toHaveBeenCalledTimes(1);
    expect(init.mock.calls[0][0]).toMatchObject({
      dataCollection: sentryDataCollection,
      integrations: [sentryTraceHeaderCleaner],
      beforeSend: sanitizeSentryEvent,
      beforeSendSpan: sanitizeSentrySpan,
    });
  });
});
