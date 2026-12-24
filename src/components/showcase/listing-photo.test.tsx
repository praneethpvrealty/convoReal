// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ListingPhoto } from './listing-photo';

const HOST = 'https://proj.supabase.co';
const photo = (n: number) =>
  `${HOST}/storage/v1/object/public/property-images/acct/img-${n}.jpg`;

const complete = (value: boolean) =>
  vi
    .spyOn(HTMLImageElement.prototype, 'complete', 'get')
    .mockReturnValue(value);

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', HOST);
  complete(false);
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('[PRP-101] listing photo', () => {
  it('falls back to the original before reporting a failure', () => {
    const onError = vi.fn();
    const { rerender } = render(
      <ListingPhoto src={photo(1)} alt="Villa" sizes="50vw" onError={onError} />
    );
    const img = screen.getByAltText('Villa');
    expect(img.getAttribute('srcset')).toContain('/_next/image?url=');

    fireEvent.error(img);
    expect(img.hasAttribute('srcset')).toBe(false);
    expect(img.getAttribute('src')).toBe(photo(1));
    expect(onError).not.toHaveBeenCalled();

    fireEvent.error(img);
    expect(onError).toHaveBeenCalledTimes(1);

    rerender(
      <ListingPhoto src={photo(2)} alt="Villa" sizes="50vw" onError={onError} />
    );
    expect(img.getAttribute('srcset')).toContain('/_next/image?url=');
  });

  it('falls back when the resized copy failed before the page was ready', () => {
    complete(true);
    render(<ListingPhoto src={photo(1)} alt="Villa" sizes="50vw" />);
    expect(screen.getByAltText('Villa').hasAttribute('srcset')).toBe(false);
  });

  it('requests nothing while the photo is held back', () => {
    render(<ListingPhoto src={undefined} alt="Villa" sizes="50vw" />);
    const img = screen.getByAltText('Villa');
    expect(img.hasAttribute('srcset')).toBe(false);
    expect(img.hasAttribute('src')).toBe(false);
  });
});
