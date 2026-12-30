import { afterEach, describe, expect, it, vi } from 'vitest';

import { newDocumentPassword } from './password';

const draw = (...values: number[]) =>
  vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
    (array as unknown as Uint32Array)[0] = values.shift()! * 2 ** 12;
    return array;
  });

afterEach(() => vi.restoreAllMocks());

describe('[DOC-006] the password suggested for a document link', () => {
  it('is six random digits', () => {
    const passwords = Array.from({ length: 2_000 }, newDocumentPassword);
    for (const password of passwords) expect(password).toMatch(/^[1-9]\d{5}$/);
    expect(new Set(passwords).size).toBeGreaterThan(1_980);
  });

  it('draws again for a number outside the range, so none is likelier', () => {
    const random = draw(0, 99_999, 1_000_000, 2 ** 20 - 1, 483_926);
    expect(newDocumentPassword()).toBe('483926');
    expect(random).toHaveBeenCalledTimes(5);
  });

  it.each([100_000, 999_999])('can be %i', (value) => {
    draw(value);
    expect(newDocumentPassword()).toBe(String(value));
  });
});
