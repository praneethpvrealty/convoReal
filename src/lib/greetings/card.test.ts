import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { generateAiImage, accountBrandImage, renderNameStrip } = vi.hoisted(
  () => ({
    generateAiImage: vi.fn(),
    accountBrandImage: vi.fn(),
    renderNameStrip: vi.fn(),
  })
);

vi.mock('@/lib/ai/image-gen', () => ({ generateAiImage }));
vi.mock('@/lib/showcase/account-showcase-url', () => ({ accountBrandImage }));
vi.mock('./name-strip', () => ({ renderNameStrip }));

import { brandGreetingArt, designGreetingCard } from './card';

const NAVY = { r: 10, g: 20, b: 60 };
const GOLD = { r: 200, g: 150, b: 20 };

function block(
  width: number,
  height: number,
  background: { r: number; g: number; b: number }
) {
  return sharp({ create: { width, height, channels: 3, background } })
    .png()
    .toBuffer();
}

async function pixel(image: Buffer, left: number, top: number) {
  const [r, g, b] = await sharp(image)
    .extract({ left, top, width: 1, height: 1 })
    .raw()
    .toBuffer();
  return { r, g, b };
}

function near(
  actual: { r: number; g: number; b: number },
  wanted: { r: number; g: number; b: number }
) {
  return (['r', 'g', 'b'] as const).every(
    (key) => Math.abs(actual[key] - wanted[key]) < 12
  );
}

const request = {
  db: {} as never,
  accountId: 'account-1',
  agencyName: 'Aryavarta Ventures',
  occasionLabel: 'New Year',
};

beforeEach(async () => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
  vi.clearAllMocks();
  const art = await block(1536, 1024, NAVY);
  generateAiImage.mockResolvedValue(
    `data:image/png;base64,${art.toString('base64')}`
  );
  renderNameStrip.mockImplementation((_name, width, height) =>
    block(width, height, GOLD)
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('brandGreetingArt', () => {
  it('[BRC-008] puts a wide banner across the full width under the whole artwork', async () => {
    const card = await brandGreetingArt(await block(1536, 1024, NAVY), {
      banner: await block(1595, 836, GOLD),
      agencyName: 'Aryavarta Ventures',
    });
    const { width, height, format } = await sharp(card).metadata();
    expect([width, height, format]).toEqual([1080, 720 + 566, 'jpeg']);
    expect(near(await pixel(card, 540, 700), NAVY)).toBe(true);
    expect(near(await pixel(card, 5, 740), GOLD)).toBe(true);
  });

  it('[BRC-008] centres a square logo on its own background and keeps the card a phone shape', async () => {
    const card = await brandGreetingArt(await block(1024, 1024, NAVY), {
      banner: await block(800, 800, GOLD),
      agencyName: 'Aryavarta Ventures',
    });
    const { width, height } = await sharp(card).metadata();
    expect([width, height]).toEqual([1080, 1080 + 360]);
    expect(near(await pixel(card, 5, 1100), GOLD)).toBe(true);
  });
});

describe('designGreetingCard', () => {
  it('[BRC-008] carries the banner saved in Showcase settings', async () => {
    accountBrandImage.mockResolvedValue('property-images/account-1/brand.jpg');
    const banner = await block(1595, 836, GOLD);
    const fetchMock = vi
      .fn<(url: URL) => Promise<Response>>()
      .mockResolvedValue(new Response(new Uint8Array(banner)));
    vi.stubGlobal('fetch', fetchMock);

    const card = await designGreetingCard(request);

    expect(String(fetchMock.mock.calls[0][0])).toBe(
      'https://project.supabase.co/storage/v1/object/public/property-images/account-1/brand.jpg'
    );
    expect(card.mimeType).toBe('image/jpeg');
    expect((await sharp(card.buffer).metadata()).height).toBe(1286);
    expect(renderNameStrip).not.toHaveBeenCalled();
    expect(generateAiImage).toHaveBeenCalledWith(
      expect.objectContaining({
        aspectRatio: '3:2',
        feature: 'greetings_image',
      })
    );
  });

  it.each([null, 'https://elsewhere.example/brand.jpg'])(
    '[BRC-008] carries the agency name when the banner is %s',
    async (stored) => {
      accountBrandImage.mockResolvedValue(stored);
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);

      const card = await designGreetingCard(request);

      expect(fetchMock).not.toHaveBeenCalled();
      expect(renderNameStrip).toHaveBeenCalledWith(
        'Aryavarta Ventures',
        1080,
        200
      );
      expect((await sharp(card.buffer).metadata()).height).toBe(920);
    }
  );

  it('[BRC-008] keeps the artwork when the banner cannot be loaded', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    accountBrandImage.mockResolvedValue('property-images/account-1/brand.jpg');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('gone', { status: 404 }))
    );

    const card = await designGreetingCard(request);

    expect(card.mimeType).toBe('image/png');
    expect((await sharp(card.buffer).metadata()).width).toBe(1536);
    errorSpy.mockRestore();
  });
});
