// @vitest-environment happy-dom

import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { WebAnalytics } from './web-analytics';

const { props } = vi.hoisted(() => ({
  props: [] as {
    beforeSend: (event: { type: 'pageview'; url: string }) => unknown;
  }[],
}));

vi.mock('@vercel/analytics/react', () => ({
  Analytics: (given: (typeof props)[number]) => {
    props.push(given);
    return null;
  },
}));

afterEach(cleanup);

it.each([
  [
    'https://site.example.com/reset-password#token=made-up_token',
    'https://site.example.com/reset-password',
  ],
  [
    'https://site.example.com/?utm_source=ad#access_token=made-up',
    'https://site.example.com/?utm_source=ad',
  ],
  [
    'https://site.example.com/pricing?plan=pro',
    'https://site.example.com/pricing?plan=pro',
  ],
])(
  '[ACC-046] page analytics never get what follows the # in %s',
  (url, sent) => {
    render(<WebAnalytics />);
    expect(props.at(-1)!.beforeSend({ type: 'pageview', url })).toEqual({
      type: 'pageview',
      url: sent,
    });
  }
);
