// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "enableJavaScriptEvaluation": true, "disableJavaScriptFileLoading": true, "handleDisabledFileLoadingAsSuccess": true, "suppressInsecureJavaScriptEnvironmentWarning": true } }

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearMetaRuntime,
  clickAButton,
  goToAddress,
  restoreTabFromCache,
  runMetaRuntime,
  traverseToAddress,
} from '@/test/fake-meta-pixel-runtime';

type PixelModule = typeof import('./meta-pixel');
type Fbq = ((...args: unknown[]) => void) & {
  queue: IArguments[];
  disablePushState?: boolean;
};

const PIXEL = '123456789012345';
const SHOWCASE = '555555555555555';
const OTHER_SHOWCASE = '777777777777777';

let loaded: PixelModule | null = null;

async function load(): Promise<PixelModule> {
  vi.resetModules();
  loaded = await import('./meta-pixel');
  return loaded;
}

function fbq(): Fbq {
  return (window as unknown as { fbq: Fbq }).fbq;
}

function queued(): unknown[][] {
  return fbq().queue.map((call) => Array.from(call));
}

beforeEach(() => {
  clearMetaRuntime();
  window.history.replaceState({}, '', '/');
});

afterEach(() => {
  loaded?.stopShowcasePixel(SHOWCASE);
  loaded?.stopShowcasePixel(OTHER_SHOWCASE);
  loaded = null;
});

describe('Meta Pixel on the sign-up page [ACC-016]', () => {
  it('accepts only a numeric pixel id', async () => {
    const { parseMetaPixelId } = await load();
    expect(parseMetaPixelId(PIXEL)).toBe(PIXEL);
    expect(parseMetaPixelId(`  ${PIXEL}\n`)).toBe(PIXEL);
    expect(parseMetaPixelId(undefined)).toBeNull();
    expect(parseMetaPixelId(null)).toBeNull();
    expect(parseMetaPixelId('')).toBeNull();
    expect(parseMetaPixelId('your-pixel-id')).toBeNull();
    expect(parseMetaPixelId("1');alert(1);('")).toBeNull();
  });

  it('starts one pixel with automatic collection off and reports the page view to it alone', async () => {
    const { startMetaPixel } = await load();

    startMetaPixel(PIXEL);

    expect(fbq().disablePushState).toBe(true);
    expect(queued()).toEqual([
      ['set', 'autoConfig', false, PIXEL],
      ['init', PIXEL],
      ['set', 'trackSingleOnly', true, PIXEL],
      ['trackSingle', PIXEL, 'PageView'],
    ]);
    expect(runMetaRuntime()).toEqual({ [PIXEL]: ['PageView'] });
  });

  it('sends nothing for later page changes, clicks or a restored tab', async () => {
    const { startMetaPixel, trackMetaPixel } = await load();
    window.history.replaceState({}, '', '/signup');
    startMetaPixel(PIXEL);
    trackMetaPixel(PIXEL, 'CompleteRegistration');
    const received = runMetaRuntime();

    clickAButton();
    goToAddress('/login');
    goToAddress('/dashboard');
    clickAButton();
    traverseToAddress('/login');
    restoreTabFromCache();
    fbq()('track', 'Lead');

    expect(received).toEqual({
      [PIXEL]: ['PageView', 'CompleteRegistration'],
    });
  });

  it('does not start the same pixel twice', async () => {
    const { startMetaPixel } = await load();

    startMetaPixel(PIXEL);
    startMetaPixel(PIXEL);

    expect(queued().filter(([name]) => name === 'init')).toHaveLength(1);
    expect(runMetaRuntime()).toEqual({ [PIXEL]: ['PageView'] });
  });

  it('injects the loader once', async () => {
    const { startMetaPixel } = await load();

    startMetaPixel(PIXEL);
    startMetaPixel('999999999999999');

    expect(document.querySelectorAll('#meta-pixel-script')).toHaveLength(1);
  });

  it('reports an event only to a pixel it started', async () => {
    const { startMetaPixel, trackMetaPixel } = await load();

    trackMetaPixel(PIXEL, 'CompleteRegistration');
    expect((window as unknown as { fbq?: Fbq }).fbq).toBeUndefined();

    startMetaPixel(PIXEL);
    trackMetaPixel(PIXEL, 'CompleteRegistration');
    trackMetaPixel('999999999999999', 'CompleteRegistration');

    expect(runMetaRuntime()).toEqual({
      [PIXEL]: ['PageView', 'CompleteRegistration'],
    });
  });
});

describe('The sign-up pixel and a showcase pixel in one tab [ACC-017]', () => {
  it('sends a showcase opened after sign-up to the showcase pixel alone', async () => {
    const pixel = await load();

    pixel.startMetaPixel(PIXEL);
    pixel.trackMetaPixel(PIXEL, 'CompleteRegistration');

    pixel.startShowcasePixel(SHOWCASE);
    pixel.trackShowcasePixel('ViewContent', { content_ids: ['PROP-1'] });
    pixel.trackShowcasePixel('Lead', { content_name: 'Villa' });
    pixel.trackShowcasePixel('CompleteRegistration', { status: true });
    pixel.trackShowcasePixel('ShareProperty', { content_ids: ['PROP-1'] });

    expect(runMetaRuntime()).toEqual({
      [PIXEL]: ['PageView', 'CompleteRegistration'],
      [SHOWCASE]: [
        'PageView',
        'ViewContent',
        'Lead',
        'CompleteRegistration',
        'ShareProperty',
      ],
    });
  });

  it('keeps reporting to the showcase pixel alone once Meta has loaded', async () => {
    const pixel = await load();
    pixel.startMetaPixel(PIXEL);
    const received = runMetaRuntime();

    pixel.startShowcasePixel(SHOWCASE);
    pixel.trackShowcasePixel('Contact', { contact_method: 'phone' });

    expect(received).toEqual({
      [PIXEL]: ['PageView'],
      [SHOWCASE]: ['PageView', 'Contact'],
    });
  });

  it('sends nothing from a showcase that has no pixel of its own', async () => {
    const pixel = await load();
    pixel.startMetaPixel(PIXEL);

    pixel.trackShowcasePixel('CompleteRegistration', { status: true });
    pixel.trackShowcasePixel('Lead');

    expect(runMetaRuntime()).toEqual({ [PIXEL]: ['PageView'] });
  });

  it('gives a showcase pixel on its own the events it always had', async () => {
    const pixel = await load();

    pixel.startShowcasePixel(`  ${SHOWCASE} `);
    pixel.trackShowcasePixel('Search', { search_string: 'villa' });
    pixel.trackShowcasePixel('FilterProperties', { category: 'Villa' });
    pixel.trackShowcasePixel('Contact');

    expect(queued()).toEqual([
      ['init', SHOWCASE],
      ['set', 'trackSingleOnly', true, SHOWCASE],
      ['trackSingle', SHOWCASE, 'PageView'],
      ['trackSingle', SHOWCASE, 'Search', { search_string: 'villa' }],
      [
        'trackSingleCustom',
        SHOWCASE,
        'FilterProperties',
        { category: 'Villa' },
      ],
      ['trackSingle', SHOWCASE, 'Contact', undefined],
    ]);
    expect(runMetaRuntime()).toEqual({
      [SHOWCASE]: ['PageView', 'Search', 'FilterProperties', 'Contact'],
    });
  });

  it('reports a page view each time a showcase opens and starts its pixel once', async () => {
    const pixel = await load();

    pixel.startShowcasePixel(SHOWCASE);
    pixel.stopShowcasePixel(SHOWCASE);
    pixel.startShowcasePixel(SHOWCASE);

    expect(queued().filter(([name]) => name === 'init')).toHaveLength(1);
    expect(runMetaRuntime()).toEqual({ [SHOWCASE]: ['PageView', 'PageView'] });
  });

  it('stops reporting when the showcase closes, and never to the previous showcase', async () => {
    const pixel = await load();

    pixel.startShowcasePixel(SHOWCASE);
    pixel.stopShowcasePixel(SHOWCASE);
    pixel.trackShowcasePixel('Lead');

    pixel.startShowcasePixel(OTHER_SHOWCASE);
    pixel.stopShowcasePixel(SHOWCASE);
    pixel.trackShowcasePixel('Contact');

    expect(runMetaRuntime()).toEqual({
      [SHOWCASE]: ['PageView'],
      [OTHER_SHOWCASE]: ['PageView', 'Contact'],
    });
  });

  it('starts the sign-up pixel in a tab a showcase opened first, and neither hears the other', async () => {
    const pixel = await load();
    window.history.replaceState({}, '', '/seller/acme');
    pixel.startShowcasePixel(SHOWCASE);
    pixel.trackShowcasePixel('Lead');
    const received = runMetaRuntime();

    pixel.stopShowcasePixel(SHOWCASE);
    goToAddress('/signup');
    pixel.startMetaPixel(PIXEL);
    pixel.trackMetaPixel(PIXEL, 'CompleteRegistration');
    goToAddress('/dashboard');
    clickAButton();

    expect(received).toEqual({
      [SHOWCASE]: ['PageView', 'Lead'],
      [PIXEL]: ['PageView', 'CompleteRegistration'],
    });
  });

  it('keeps a command addressed to every pixel away from both', async () => {
    const pixel = await load();
    pixel.startMetaPixel(PIXEL);
    pixel.startShowcasePixel(SHOWCASE);
    const received = runMetaRuntime();

    fbq()('track', 'Lead');
    fbq()('trackCustom', 'ShareProperty');
    restoreTabFromCache();

    expect(received).toEqual({
      [PIXEL]: ['PageView'],
      [SHOWCASE]: ['PageView', 'PageView'],
    });
  });
});

describe('A showcase pixel hears only its own showcase [ACC-018]', () => {
  it('loads Meta with its own page-change reporting off', async () => {
    const pixel = await load();

    pixel.startShowcasePixel(SHOWCASE);

    expect(fbq().disablePushState).toBe(true);
  });

  it('reports a page view when the showcase opens and each time the showcase changes the address', async () => {
    const pixel = await load();
    window.history.replaceState({}, '', '/seller/acme');
    pixel.startShowcasePixel(SHOWCASE);
    const received = runMetaRuntime();

    goToAddress('/seller/acme?property_id=CR-001');
    pixel.trackShowcasePageChange();
    pixel.trackShowcasePixel('ViewContent', { content_ids: ['CR-001'] });
    pixel.trackShowcasePageChange();
    goToAddress('/seller/acme');
    pixel.trackShowcasePageChange();

    expect(received).toEqual({
      [SHOWCASE]: ['PageView', 'PageView', 'ViewContent', 'PageView'],
    });
  });

  it('reports a page view when Back or Forward lands on an address the showcase set', async () => {
    const pixel = await load();
    window.history.replaceState({}, '', '/seller/acme');
    pixel.startShowcasePixel(SHOWCASE);
    const received = runMetaRuntime();
    goToAddress('/seller/acme?property_id=CR-001');
    pixel.trackShowcasePageChange();

    traverseToAddress('/seller/acme');
    traverseToAddress('/seller/acme?property_id=CR-001');

    expect(received).toEqual({
      [SHOWCASE]: ['PageView', 'PageView', 'PageView', 'PageView'],
    });
  });

  it('reports a page view when the showcase comes back from the back/forward cache', async () => {
    const pixel = await load();
    window.history.replaceState({}, '', '/seller/acme');
    pixel.startMetaPixel(PIXEL);
    pixel.startShowcasePixel(SHOWCASE);
    const received = runMetaRuntime();

    restoreTabFromCache();

    expect(received).toEqual({
      [PIXEL]: ['PageView'],
      [SHOWCASE]: ['PageView', 'PageView'],
    });
  });

  it('keeps Meta automatic click events while the showcase is open', async () => {
    const pixel = await load();
    pixel.startShowcasePixel(SHOWCASE);
    const received = runMetaRuntime();

    clickAButton();

    expect(received).toEqual({
      [SHOWCASE]: ['PageView', 'SubscribedButtonClick'],
    });
  });

  it('sends the pixel nothing after its showcase closes, whatever the tab does next', async () => {
    const pixel = await load();
    window.history.replaceState({}, '', '/seller/acme');
    pixel.startShowcasePixel(SHOWCASE);
    const received = runMetaRuntime();
    goToAddress('/seller/acme?property_id=CR-001');
    pixel.trackShowcasePageChange();

    pixel.stopShowcasePixel(SHOWCASE);
    goToAddress('/signup');
    pixel.trackShowcasePageChange();
    clickAButton();
    goToAddress('/dashboard');
    clickAButton();
    traverseToAddress('/signup');
    traverseToAddress('/seller/acme?property_id=CR-001');
    restoreTabFromCache();
    pixel.trackShowcasePixel('Lead');

    expect(received).toEqual({ [SHOWCASE]: ['PageView', 'PageView'] });
  });

  it('does not report an address the showcase did not set, while the page it leaves for is still loading', async () => {
    const pixel = await load();
    window.history.replaceState({}, '', '/dashboard');
    goToAddress('/seller/acme');
    pixel.startShowcasePixel(SHOWCASE);
    const received = runMetaRuntime();

    traverseToAddress('/dashboard');
    restoreTabFromCache();

    expect(received).toEqual({ [SHOWCASE]: ['PageView'] });
  });

  it('sends the first showcase nothing while a second one is open', async () => {
    const pixel = await load();
    window.history.replaceState({}, '', '/seller/acme');
    pixel.startShowcasePixel(SHOWCASE);
    const received = runMetaRuntime();

    pixel.stopShowcasePixel(SHOWCASE);
    goToAddress('/seller/other');
    pixel.startShowcasePixel(OTHER_SHOWCASE);
    clickAButton();
    goToAddress('/seller/other?property_id=CR-002');
    pixel.trackShowcasePageChange();
    restoreTabFromCache();

    expect(received).toEqual({
      [SHOWCASE]: ['PageView'],
      [OTHER_SHOWCASE]: [
        'PageView',
        'SubscribedButtonClick',
        'PageView',
        'PageView',
      ],
    });
  });

  it('silences the previous showcase even when it was never closed', async () => {
    const pixel = await load();
    pixel.startShowcasePixel(SHOWCASE);
    const received = runMetaRuntime();

    pixel.startShowcasePixel(OTHER_SHOWCASE);
    clickAButton();

    expect(received).toEqual({
      [SHOWCASE]: ['PageView'],
      [OTHER_SHOWCASE]: ['PageView', 'SubscribedButtonClick'],
    });
  });

  it('gives a reopened showcase its page views and events again, without the automatic ones', async () => {
    const pixel = await load();
    window.history.replaceState({}, '', '/seller/acme');
    pixel.startShowcasePixel(SHOWCASE);
    const received = runMetaRuntime();
    pixel.stopShowcasePixel(SHOWCASE);
    goToAddress('/articles/buying-land');

    traverseToAddress('/seller/acme');
    pixel.startShowcasePixel(SHOWCASE);
    clickAButton();
    pixel.trackShowcasePixel('Lead');

    expect(received).toEqual({ [SHOWCASE]: ['PageView', 'PageView', 'Lead'] });
  });

  it('starts no pixel on a Meta script that reports page changes for the whole tab', async () => {
    const pixel = await load();
    const foreign = Object.assign(
      function (...args: unknown[]) {
        foreign.queue.push(args);
      },
      { queue: [] as unknown[][] }
    );
    (window as unknown as { fbq: unknown }).fbq = foreign;

    pixel.startShowcasePixel(SHOWCASE);
    pixel.trackShowcasePixel('Lead');
    pixel.startMetaPixel(PIXEL);
    pixel.trackMetaPixel(PIXEL, 'CompleteRegistration');

    expect(foreign.queue).toEqual([]);
  });
});
