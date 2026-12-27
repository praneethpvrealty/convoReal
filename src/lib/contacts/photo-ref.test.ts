import { describe, expect, it } from 'vitest';

import {
  contactPhotoObjectKey,
  contactPhotoQueryKey,
  hasContactPhoto,
} from './photo-ref';

describe('[CTM-027] contact photo references', () => {
  it('treats only a stored contact photo as one', () => {
    expect(
      hasContactPhoto({ id: 'c', avatar_url: 'contact-photos/a/c.jpg' })
    ).toBe(true);
    for (const avatar_url of [null, undefined, '', 'https://x.test/me.jpg']) {
      expect(hasContactPhoto({ id: 'c', avatar_url })).toBe(false);
    }
    expect(hasContactPhoto(null)).toBe(false);
  });

  it('gives a replaced photo a new cache key', () => {
    expect(
      contactPhotoQueryKey({ id: 'c', avatar_url: 'contact-photos/a/1.jpg' })
    ).not.toEqual(
      contactPhotoQueryKey({ id: 'c', avatar_url: 'contact-photos/a/2.jpg' })
    );
  });

  it("resolves a key only inside the caller's own account", () => {
    expect(contactPhotoObjectKey('a', 'contact-photos/a/c.jpg')).toBe(
      'a/c.jpg'
    );
    for (const value of [
      'contact-photos/b/c.jpg',
      'contact-photos/a/../b/c.jpg',
      'contact-photos/ab/c.jpg',
      'property-documents/a/c.jpg',
      'a/c.jpg',
      null,
    ]) {
      expect(contactPhotoObjectKey('a', value)).toBeNull();
    }
  });
});
