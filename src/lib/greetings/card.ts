import type { SupabaseClient } from '@supabase/supabase-js';
import sharp from 'sharp';
import { generateAiImage } from '@/lib/ai/image-gen';
import { accountBrandImage } from '@/lib/showcase/account-showcase-url';
import { isCurrentStoragePublicUrl, storagePublicUrl } from '@/lib/storage/url';
import { greetingImagePrompt } from './generate';
import { renderNameStrip } from './name-strip';

const CARD_WIDTH = 1080;
const CARD_MAX_HEIGHT = 1350;
const CENTERED_BANNER_HEIGHT = 300;
const CENTERED_BANNER_PADDING = 30;
const NAME_STRIP_HEIGHT = 200;
const BANNER_TIMEOUT_MS = 4_000;

interface Strip {
  image: Buffer;
  height: number;
}

async function loadBanner(
  db: SupabaseClient,
  accountId: string
): Promise<Buffer | null> {
  const stored = await accountBrandImage(db, accountId);
  if (!stored) return null;
  const url = new URL(storagePublicUrl(stored));
  if (!isCurrentStoragePublicUrl(url)) return null;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(BANNER_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Brand banner fetch failed (${response.status})`);
  }
  return Buffer.from(await response.arrayBuffer());
}

async function bannerStrip(banner: Buffer, room: number): Promise<Strip> {
  const upright = await sharp(banner)
    .rotate()
    .flatten({ background: '#ffffff' })
    .png()
    .toBuffer({ resolveWithObject: true });
  const fullHeight = Math.round(
    (CARD_WIDTH * upright.info.height) / upright.info.width
  );
  if (fullHeight <= room) {
    return {
      image: await sharp(upright.data)
        .resize(CARD_WIDTH, fullHeight, { fit: 'fill' })
        .png()
        .toBuffer(),
      height: fullHeight,
    };
  }
  const [r, g, b] = await sharp(upright.data)
    .extract({ left: 0, top: 0, width: 1, height: 1 })
    .raw()
    .toBuffer();
  const height = CENTERED_BANNER_HEIGHT + CENTERED_BANNER_PADDING * 2;
  const image = await sharp({
    create: { width: CARD_WIDTH, height, channels: 3, background: { r, g, b } },
  })
    .composite([
      {
        input: await sharp(upright.data)
          .resize({
            width: CARD_WIDTH - CENTERED_BANNER_PADDING * 2,
            height: CENTERED_BANNER_HEIGHT,
            fit: 'inside',
          })
          .toBuffer(),
      },
    ])
    .png()
    .toBuffer();
  return { image, height };
}

/** The agency's own banner under the artwork, or its name when it has none. */
export async function brandGreetingArt(
  art: Buffer,
  { banner, agencyName }: { banner: Buffer | null; agencyName: string }
): Promise<Buffer> {
  const top = await sharp(art)
    .resize({ width: CARD_WIDTH })
    .flatten({ background: '#ffffff' })
    .png()
    .toBuffer({ resolveWithObject: true });
  const strip: Strip = banner
    ? await bannerStrip(banner, CARD_MAX_HEIGHT - top.info.height)
    : {
        image: await renderNameStrip(agencyName, CARD_WIDTH, NAME_STRIP_HEIGHT),
        height: NAME_STRIP_HEIGHT,
      };
  return sharp({
    create: {
      width: CARD_WIDTH,
      height: top.info.height + strip.height,
      channels: 3,
      background: '#ffffff',
    },
  })
    .composite([
      { input: top.data, left: 0, top: 0 },
      { input: strip.image, left: 0, top: top.info.height },
    ])
    .jpeg({ quality: 88 })
    .toBuffer();
}

/**
 * The festive artwork with the agency's banner under it. Artwork that cannot
 * be branded is still a card, so a missing banner never loses the picture.
 */
export async function designGreetingCard({
  db,
  accountId,
  agencyName,
  occasionLabel,
  timeoutMs,
}: {
  db: SupabaseClient;
  accountId: string;
  agencyName: string;
  occasionLabel: string;
  timeoutMs?: number;
}): Promise<{ buffer: Buffer; mimeType: string }> {
  const dataUri = await generateAiImage({
    prompt: greetingImagePrompt(occasionLabel),
    provider: 'huggingface',
    aspectRatio: '3:2',
    timeoutMs,
    feature: 'greetings_image',
  });
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUri);
  if (!match) throw new Error('The image provider returned no picture');
  const art = Buffer.from(match[2], 'base64');
  try {
    const banner = await loadBanner(db, accountId);
    return {
      buffer: await brandGreetingArt(art, { banner, agencyName }),
      mimeType: 'image/jpeg',
    };
  } catch (err) {
    console.error(
      '[Greetings] card left unbranded:',
      err instanceof Error ? err.message : err
    );
    return { buffer: art, mimeType: match[1] };
  }
}
