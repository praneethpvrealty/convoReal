// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { readFavorites, safeFavoriteHref } from './favorites-storage';

describe('sidebar favourites only ever link inside the app', () => {
  beforeEach(() => window.localStorage.clear());

  it('keeps an in-app path exactly as it was starred', () => {
    for (const href of [
      '/pulse',
      '/settings?tab=showcase',
      '/contacts?q=asha rao#notes',
    ])
      expect(safeFavoriteHref(href)).toBe(href);
  });

  it('rejects a script URL, another host and anything that is not a path', () => {
    for (const href of [
      'javascript:alert(1)',
      ' javascript:alert(1)',
      'https://evil.example/pulse',
      '//evil.example',
      '/\\evil.example',
      '/pulse\n',
      'pulse',
      '',
      null,
      42,
    ])
      expect(safeFavoriteHref(href)).toBeNull();
  });

  it('drops tampered entries when reading favourites back from storage', () => {
    window.localStorage.setItem(
      'convoreal_favorites',
      JSON.stringify([
        { label: 'Pulse', href: '/pulse', icon: 'Activity' },
        { label: 'Bad', href: 'javascript:alert(1)', icon: 'Home' },
        { label: 'Elsewhere', href: '//evil.example', icon: 'Home' },
        { href: '/no-label' },
        { label: 'No icon', href: '/today' },
        'not an object',
        null,
      ])
    );
    expect(readFavorites()).toEqual([
      { label: 'Pulse', href: '/pulse', icon: 'Activity' },
      { label: 'No icon', href: '/today', icon: '' },
    ]);
  });
});
