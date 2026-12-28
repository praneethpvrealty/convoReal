import * as Sentry from '@sentry/nextjs';
import {
  sanitizeSentryEvent,
  sanitizeSentrySpan,
  sentryDataCollection,
  sentryTraceHeaderCleaner,
} from './src/lib/monitoring/sanitize';

const dsn = process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN;
const environment =
  process.env.SENTRY_ENVIRONMENT ??
  process.env.VERCEL_ENV ??
  process.env.NODE_ENV;

Sentry.init({
  dsn,
  enabled: Boolean(dsn) && process.env.NODE_ENV !== 'test',
  environment,
  release: process.env.SENTRY_RELEASE ?? process.env.VERCEL_GIT_COMMIT_SHA,
  dataCollection: sentryDataCollection,
  tracesSampleRate: environment === 'production' ? 0.1 : 0,
  integrations: [sentryTraceHeaderCleaner],
  beforeSend: sanitizeSentryEvent,
  beforeSendSpan: sanitizeSentrySpan,
});
