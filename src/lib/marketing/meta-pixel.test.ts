// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from 'vitest';

type PixelModule = typeof import('./meta-pixel');
type FbqStub = ReturnType<typeof vi.fn> & { disablePushState?: boolean };

const PIXEL = '123456789012345';

async function load(): Promise<PixelModule> {
  vi.resetModules();
  return import('./meta-pixel');
}

function stubFbq(): FbqStub {
  const fbq: FbqStub = vi.fn();
  (window as unknown as { fbq?: FbqStub }).fbq = fbq;
  return fbq;
}

describe('Meta Pixel on the sign-up page [ACC-016]', () => {
  beforeEach(() => {
    delete (window as unknown as { fbq?: FbqStub }).fbq;
    document.head.innerHTML = '';
  });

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
    const fbq = stubFbq();

    startMetaPixel(PIXEL);

    expect(fbq.disablePushState).toBe(true);
    expect(fbq.mock.calls).toEqual([
      ['set', 'autoConfig', false, PIXEL],
      ['init', PIXEL],
      ['trackSingle', PIXEL, 'PageView'],
    ]);
    expect(document.getElementById('meta-pixel-script')).toBeNull();
  });

  it('does not start the same pixel twice', async () => {
    const { startMetaPixel } = await load();
    const fbq = stubFbq();

    startMetaPixel(PIXEL);
    startMetaPixel(PIXEL);

    expect(fbq.mock.calls.filter(([name]) => name === 'init')).toHaveLength(1);
    expect(
      fbq.mock.calls.filter(([name]) => name === 'trackSingle')
    ).toHaveLength(1);
  });

  it('injects the loader once when no pixel is on the page yet', async () => {
    const { startMetaPixel } = await load();

    startMetaPixel(PIXEL);
    startMetaPixel('999999999999999');

    expect(document.querySelectorAll('#meta-pixel-script')).toHaveLength(1);
  });

  it('reports an event only to a pixel it started', async () => {
    const { startMetaPixel, trackMetaPixel } = await load();
    const fbq = stubFbq();

    trackMetaPixel(PIXEL, 'CompleteRegistration');
    expect(fbq).not.toHaveBeenCalled();

    startMetaPixel(PIXEL);
    fbq.mockClear();
    trackMetaPixel(PIXEL, 'CompleteRegistration');
    trackMetaPixel('999999999999999', 'CompleteRegistration');

    expect(fbq.mock.calls).toEqual([
      ['trackSingle', PIXEL, 'CompleteRegistration'],
    ]);
  });
});
