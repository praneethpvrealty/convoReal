'use client';

import { Analytics, type BeforeSendEvent } from '@vercel/analytics/react';

export const withoutFragment = (event: BeforeSendEvent): BeforeSendEvent => ({
  ...event,
  url: event.url.split('#', 1)[0],
});

export function WebAnalytics() {
  return <Analytics beforeSend={withoutFragment} />;
}
