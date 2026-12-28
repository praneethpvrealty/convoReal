import { describe, expect, it, vi } from 'vitest';
import {
  sanitizeSentryBreadcrumb,
  sanitizeSentryEvent,
  sanitizeSentryTransaction,
  sentryTraceHeaderCleaner,
} from './sentry-sanitize';

const { init } = vi.hoisted(() => ({ init: vi.fn() }));

vi.mock('@sentry/react-native', () => ({ init }));

describe('mobile Sentry setup', () => {
  it('cleans breadcrumbs, errors and sampled traces before they are sent', async () => {
    vi.stubGlobal('__DEV__', false);
    await import('./monitoring');

    expect(init).toHaveBeenCalledTimes(1);
    expect(init.mock.calls[0][0]).toMatchObject({
      sendDefaultPii: false,
      integrations: [sentryTraceHeaderCleaner],
      beforeBreadcrumb: sanitizeSentryBreadcrumb,
      beforeSend: sanitizeSentryEvent,
      beforeSendTransaction: sanitizeSentryTransaction,
    });
  });
});
