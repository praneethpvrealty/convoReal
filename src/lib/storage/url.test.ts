import { describe, it, expect, beforeEach } from 'vitest';
import { foreignStoragePaths } from '@/test/foreign-storage-paths';
import { ownObjectKey, storagePublicUrl, storageObjectPath } from './url';

const NEW = 'https://newref.supabase.co';
const OLD = 'https://cvmgojajtegbuuujtptn.supabase.co';
const PUB = '/storage/v1/object/public/';

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = NEW;
});

describe('storagePublicUrl', () => {
  it('builds a URL from a bucket-relative path', () => {
    expect(storagePublicUrl('property-images/acc/img.jpg')).toBe(
      `${NEW}${PUB}property-images/acc/img.jpg`
    );
  });

  it('tolerates a leading slash on the path', () => {
    expect(storagePublicUrl('/property-images/acc/img.jpg')).toBe(
      `${NEW}${PUB}property-images/acc/img.jpg`
    );
  });

  it('re-bases a legacy absolute URL from an old project ref onto the current host', () => {
    expect(storagePublicUrl(`${OLD}${PUB}property-images/acc/img.jpg`)).toBe(
      `${NEW}${PUB}property-images/acc/img.jpg`
    );
  });

  it('re-bases the render/transform URL form and preserves the query', () => {
    const render = `${OLD}/storage/v1/render/image/public/property-images/acc/img.jpg?width=160`;
    expect(storagePublicUrl(render)).toBe(
      `${NEW}/storage/v1/render/image/public/property-images/acc/img.jpg?width=160`
    );
  });

  it('leaves an external absolute URL untouched', () => {
    const ext = 'https://pps.whatsapp.net/v/t61/avatar.jpg';
    expect(storagePublicUrl(ext)).toBe(ext);
  });

  it('passes through data: and blob: URLs', () => {
    expect(storagePublicUrl('data:image/png;base64,AAAA')).toBe(
      'data:image/png;base64,AAAA'
    );
    expect(storagePublicUrl('blob:abc')).toBe('blob:abc');
  });

  it('returns empty string for nullish/empty input', () => {
    expect(storagePublicUrl(null)).toBe('');
    expect(storagePublicUrl(undefined)).toBe('');
    expect(storagePublicUrl('   ')).toBe('');
  });
});

describe('storageObjectPath', () => {
  it('extracts the bucket-relative path from an absolute URL', () => {
    expect(storageObjectPath(`${OLD}${PUB}property-images/acc/img.jpg`)).toBe(
      'property-images/acc/img.jpg'
    );
  });

  it('strips a query string', () => {
    expect(
      storageObjectPath(`${NEW}${PUB}property-images/acc/img.jpg?token=x`)
    ).toBe('property-images/acc/img.jpg');
  });

  it('returns a relative path unchanged', () => {
    expect(storageObjectPath('property-images/acc/img.jpg')).toBe(
      'property-images/acc/img.jpg'
    );
  });

  it('returns null for an external URL', () => {
    expect(
      storageObjectPath('https://pps.whatsapp.net/v/avatar.jpg')
    ).toBeNull();
  });

  it('returns null for nullish input', () => {
    expect(storageObjectPath(null)).toBeNull();
    expect(storageObjectPath('')).toBeNull();
  });
});

describe('[ACC-044] ownObjectKey', () => {
  it("returns the key of an object in the caller's own folder", () => {
    expect(ownObjectKey('papers', 'acc-1', 'papers/acc-1/deed.pdf')).toBe(
      'acc-1/deed.pdf'
    );
    expect(
      ownObjectKey('papers', 'acc-1/deal-1', 'papers/acc-1/deal-1/a..b.pdf')
    ).toBe('acc-1/deal-1/a..b.pdf');
  });

  it.each([
    ...foreignStoragePaths('papers', 'acc-1'),
    ...foreignStoragePaths('papers', 'acc-1/deal-1'),
    ['behind a backslash', 'papers/acc-1/..\\acc-2/a.jpg'],
    ['behind a tab', 'papers/acc-1/.\t./acc-2/a.jpg'],
  ])('refuses a path %s', (_, path) => {
    const folder = path.includes('deal-1') ? 'acc-1/deal-1' : 'acc-1';
    expect(ownObjectKey('papers', folder, path)).toBeNull();
  });

  it('refuses everything when the folder or the path is missing', () => {
    expect(ownObjectKey('papers', undefined, 'papers/undefined/a')).toBeNull();
    expect(ownObjectKey('papers', '', 'papers//a')).toBeNull();
    expect(ownObjectKey('papers', 'acc-1', null)).toBeNull();
  });
});
