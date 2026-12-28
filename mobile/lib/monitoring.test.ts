import { describe, expect, it, vi } from 'vitest';
import {
  sanitizeSentryBreadcrumb,
  sanitizeSentryEvent,
  sanitizeSentryTransaction,
  sanitizeTraceName,
} from './sentry-sanitize';

const { init, on } = vi.hoisted(() => ({ init: vi.fn(), on: vi.fn() }));

vi.mock('@sentry/react-native', () => ({ init, getClient: () => ({ on }) }));

describe('mobile Sentry setup', () => {
  it('cleans breadcrumbs, errors and sampled traces before they are sent', async () => {
    vi.stubGlobal('__DEV__', false);
    await import('./monitoring');

    expect(init).toHaveBeenCalledTimes(1);
    expect(init.mock.calls[0][0]).toMatchObject({
      sendDefaultPii: false,
      beforeBreadcrumb: sanitizeSentryBreadcrumb,
      beforeSend: sanitizeSentryEvent,
      beforeSendTransaction: sanitizeSentryTransaction,
    });
    expect(on).toHaveBeenCalledWith('createDsc', sanitizeTraceName);
  });
});
