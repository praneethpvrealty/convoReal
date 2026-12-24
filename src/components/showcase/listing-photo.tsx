'use client';

import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
} from 'react';
import { listingPhotoSrcSet } from '@/lib/storage/photo-sizes';

interface ListingPhotoProps extends Omit<
  ComponentProps<'img'>,
  'src' | 'srcSet' | 'ref'
> {
  src: string | undefined;
  alt: string;
  sizes: string;
  imageRef?: RefObject<HTMLImageElement | null>;
}

/**
 * A listing photo at the width the screen needs. If the resized copy
 * cannot be served the original is shown, and only the original failing
 * reaches onError.
 */
export function ListingPhoto({
  src,
  alt,
  sizes,
  onError,
  imageRef,
  ...rest
}: ListingPhotoProps) {
  const ownRef = useRef<HTMLImageElement>(null);
  const ref = imageRef ?? ownRef;
  const [failedSrc, setFailedSrc] = useState<string>();
  const srcSet = src && failedSrc !== src ? listingPhotoSrcSet(src) : undefined;

  useEffect(() => {
    const img = ref.current;
    if (srcSet && img?.currentSrc && img.complete && !img.naturalWidth) {
      img.dispatchEvent(new Event('error'));
    }
  }, [ref, srcSet]);

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      {...rest}
      ref={ref}
      alt={alt}
      sizes={srcSet ? sizes : undefined}
      srcSet={srcSet}
      src={src}
      onError={(event) => {
        if (srcSet) setFailedSrc(src);
        else onError?.(event);
      }}
    />
  );
}
