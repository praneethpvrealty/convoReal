// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "enableJavaScriptEvaluation": true, "disableJavaScriptFileLoading": true, "handleDisabledFileLoadingAsSuccess": true, "suppressInsecureJavaScriptEnvironmentWarning": true } }

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearMetaRuntime,
  runMetaRuntime,
} from '@/test/fake-meta-pixel-runtime';

type PixelModule = typeof import('./meta-pixel');
type Fbq = ((...args: unknown[]) => void) & {
  queue: IArguments[];
  disablePushState?: boolean;
};

const PIXEL = '123456789012345';
const SHOWCASE = '555555555555555';
const OTHER_SHOWCASE = '777777777777777';

async function load(): Promise<PixelModule> {
  vi.resetModules();
  return import('./meta-pixel');
}

function fbq(): Fbq {
  return (window as unknown as { fbq: Fbq }).fbq;
}

function queued(): unknown[][] {
  return fbq().queue.map((call) => Array.from(call));
}

beforeEach(clearMetaRuntime);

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
      ['trackSingle', PIXEL, 'PageView'],
    ]);
    expect(runMetaRuntime()).toEqual({ [PIXEL]: ['PageView'] });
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

    expect(fbq().disablePushState).toBeUndefined();
    expect(queued()).toEqual([
      ['init', SHOWCASE],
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

  it('leaves the sign-up pixel off in a tab where a showcase pixel already reports page changes', async () => {
    const pixel = await load();
    pixel.startShowcasePixel(SHOWCASE);

    pixel.startMetaPixel(PIXEL);
    pixel.trackMetaPixel(PIXEL, 'CompleteRegistration');

    expect(fbq().disablePushState).toBeUndefined();
    expect(runMetaRuntime()).toEqual({ [SHOWCASE]: ['PageView'] });
  });
});
