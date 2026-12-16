import { posix } from 'path';
import sharp from 'sharp';
import {
  looksLikeLineArt,
  type PdfImageAsset,
} from '@/lib/pdf/image-extractor';
import { readZipEntries, type ZipEntry } from './zip';

const MAX_XML_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
const MAX_PAGES = 200;
const MAX_IMAGES = 60;
const MIN_PIXELS = 200 * 200;
const MIN_JPEG_BYTES = 20000;
const LOGO_FLAT_SHARE = 0.7;

const OFFICE_MIME_TYPES = new Set([
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

type Package = Map<string, ZipEntry>;

export function isOfficeDocument(
  mimeType: string | null | undefined,
  filename: string | null | undefined
): boolean {
  const bare = (mimeType || '').split(';')[0].trim().toLowerCase();
  return OFFICE_MIME_TYPES.has(bare) || /\.(pptx|docx)$/i.test(filename || '');
}

function openPackage(buffer: Buffer): Package {
  return new Map(
    readZipEntries(buffer, MAX_IMAGE_BYTES).map((entry) => [entry.name, entry])
  );
}

function readXml(pkg: Package, name: string): string | null {
  const entry = pkg.get(name);
  if (!entry || entry.size > MAX_XML_BYTES) return null;
  return entry.read()?.toString('utf8') ?? null;
}

function relationships(
  pkg: Package,
  partName: string
): { id: string; type: string; target: string }[] {
  const dir = posix.dirname(partName);
  const xml = readXml(pkg, `${dir}/_rels/${posix.basename(partName)}.rels`);
  if (!xml) return [];
  return [...xml.matchAll(/<Relationship\b[^>]*>/g)].flatMap(([tag]) => {
    const attr = (key: string) =>
      tag.match(new RegExp(`\\b${key}="([^"]*)"`))?.[1] ?? '';
    const target = attr('Target');
    if (!target || /\bTargetMode="External"/.test(tag)) return [];
    return [
      {
        id: attr('Id'),
        type: attr('Type'),
        target: target.startsWith('/')
          ? target.slice(1)
          : posix.normalize(posix.join(dir, target)),
      },
    ];
  });
}

function slideNames(pkg: Package): string[] {
  const targets = new Map(
    relationships(pkg, 'ppt/presentation.xml').map((r) => [r.id, r.target])
  );
  const presentation = readXml(pkg, 'ppt/presentation.xml') ?? '';
  const ordered = [...presentation.matchAll(/<p:sldId\b[^>]*\br:id="([^"]+)"/g)]
    .map((m) => targets.get(m[1]))
    .filter((name): name is string => !!name && pkg.has(name));
  if (ordered.length > 0) return ordered;

  const numbered = (name: string) =>
    Number(name.match(/^ppt\/slides\/slide(\d+)\.xml$/)?.[1]);
  return [...pkg.keys()]
    .filter((name) => Number.isFinite(numbered(name)))
    .sort((a, b) => numbered(a) - numbered(b));
}

function embeddedImages(pkg: Package, partName: string, xml: string): string[] {
  const targets = new Map(
    relationships(pkg, partName)
      .filter((r) => r.type.endsWith('/image'))
      .map((r) => [r.id, r.target])
  );
  return [...xml.matchAll(/\br:embed="([^"]+)"/g)]
    .map((m) => targets.get(m[1]))
    .filter((name): name is string => !!name);
}

function pageImages(pkg: Package): string[][] {
  const body = readXml(pkg, 'word/document.xml');
  if (body) return [embeddedImages(pkg, 'word/document.xml', body)];

  return slideNames(pkg)
    .slice(0, MAX_PAGES)
    .map((name) => {
      const xml = readXml(pkg, name);
      return !xml || /<p:sld\b[^>]*\bshow="0"/.test(xml)
        ? []
        : embeddedImages(pkg, name, xml);
    });
}

async function looksLikeLogo(jpeg: Buffer): Promise<boolean> {
  const pixels = await sharp(jpeg)
    .resize(64, 64, { fit: 'fill' })
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer();
  const buckets = new Map<number, number>();
  for (let i = 0; i + 2 < pixels.length; i += 3) {
    const key =
      ((pixels[i] >> 4) << 8) |
      ((pixels[i + 1] >> 4) << 4) |
      (pixels[i + 2] >> 4);
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }
  return Math.max(...buckets.values()) / (pixels.length / 3) >= LOGO_FLAT_SHARE;
}

async function toAsset(
  bytes: Buffer,
  page: number,
  mayBeLogo: boolean
): Promise<PdfImageAsset | null> {
  try {
    const { width, height } = await sharp(bytes).metadata();
    if (!width || !height || width * height < MIN_PIXELS) return null;
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
    const jpeg = isJpeg
      ? bytes
      : await sharp(bytes)
          .flatten({ background: '#ffffff' })
          .jpeg({ quality: 82 })
          .toBuffer();
    if (jpeg.length < MIN_JPEG_BYTES) return null;
    const isLineArt = await looksLikeLineArt(jpeg);
    if (mayBeLogo && !isLineArt && (await looksLikeLogo(jpeg))) return null;
    return { buffer: jpeg, page, width, height, isLineArt };
  } catch {
    return null;
  }
}

export async function extractOfficeImageAssets(
  buffer: Buffer
): Promise<PdfImageAsset[]> {
  const pkg = openPackage(buffer);
  const seen = new Set<string>();
  const assets: PdfImageAsset[] = [];

  const pages = pageImages(pkg);
  const isDeck = !pkg.has('word/document.xml');
  const cover = pages.findIndex((names) => names.length > 0);
  const uses = new Map<string, number>();
  for (const name of pages.flat()) uses.set(name, (uses.get(name) ?? 0) + 1);

  for (let index = 0; index < pages.length; index++) {
    for (const [position, name] of pages[index].entries()) {
      if (seen.size >= MAX_IMAGES) return assets;
      if (seen.has(name) || !/\.(jpe?g|png)$/i.test(name)) continue;
      seen.add(name);
      const bytes = pkg.get(name)?.read();
      const mayBeLogo =
        (uses.get(name) ?? 0) > 1 ||
        (index === cover && (isDeck || position === 0));
      const asset = bytes ? await toAsset(bytes, index + 1, mayBeLogo) : null;
      if (asset) assets.push(asset);
    }
  }
  return assets;
}
