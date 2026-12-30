import { describe, expect, it } from 'vitest';
import { firstLetter } from './first-letter';
import { getInitials } from './text';

describe('[UIX-060] firstLetter', () => {
  it('reads a decorative Unicode letter as the plain one', () => {
    expect(firstLetter('𝓢𝓱𝓸𝓫𝓱𝓪𝓻𝓪𝓳')).toBe('S');
    expect(getInitials('𝓢𝓱𝓸𝓫𝓱𝓪𝓻𝓪𝓳 𝓟𝓸𝓸𝓳𝓪𝓻𝔂')).toBe('SP');
  });

  it('keeps an emoji whole instead of half of it', () => {
    expect(firstLetter('🏠 Homes')).toBe('🏠');
    expect(getInitials('🏠 Homes')).toBe('🏠H');
  });

  it('leaves ordinary names and phone numbers alone', () => {
    expect(firstLetter('  ravi')).toBe('R');
    expect(firstLetter('+9198')).toBe('+');
    expect(firstLetter('शोभा')).toBe('श');
  });

  it('is empty when there is nothing to show', () => {
    expect(firstLetter('  ')).toBe('');
    expect(firstLetter(null)).toBe('');
  });
});
