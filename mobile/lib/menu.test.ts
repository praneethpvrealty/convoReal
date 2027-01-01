import { describe, expect, it } from 'vitest';

import {
  canSeeMenuRoute,
  favoriteLinks,
  isMenuRouteId,
  isWorkspaceAdmin,
  menuSectionsFor,
  MENU_LINKS,
  MENU_ROUTE_IDS,
  MENU_SECTIONS,
  normalizeFavorites,
  toggleFavorite,
} from '@/lib/menu';

describe('menu registry', () => {
  it('places every registered route in exactly one section', () => {
    const sectioned = MENU_SECTIONS.flatMap((s) => s.ids);
    expect([...sectioned].sort()).toEqual([...MENU_ROUTE_IDS].sort());
    expect(new Set(sectioned).size).toBe(sectioned.length);
  });

  it('gives every route a distinct destination', () => {
    const hrefs = MENU_ROUTE_IDS.map((id) => MENU_LINKS[id].href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});

describe('isMenuRouteId', () => {
  it('accepts registered ids and rejects anything else', () => {
    expect(isMenuRouteId('focus')).toBe(true);
    expect(isMenuRouteId('nope')).toBe(false);
    expect(isMenuRouteId(null)).toBe(false);
    expect(isMenuRouteId(7)).toBe(false);
  });

  it('does not treat inherited object keys as routes', () => {
    expect(isMenuRouteId('toString')).toBe(false);
    expect(isMenuRouteId('constructor')).toBe(false);
  });
});

describe('normalizeFavorites', () => {
  it('keeps known ids in their pinned order', () => {
    expect(normalizeFavorites(['radar', 'focus'])).toEqual(['radar', 'focus']);
  });

  it('drops ids this build no longer knows', () => {
    expect(normalizeFavorites(['focus', 'retired-screen'])).toEqual(['focus']);
  });

  it('dedupes repeats', () => {
    expect(normalizeFavorites(['focus', 'focus', 'deals'])).toEqual([
      'focus',
      'deals',
    ]);
  });

  it('falls back to empty for non-arrays — favourites have no default', () => {
    expect(normalizeFavorites(null)).toEqual([]);
    expect(normalizeFavorites(undefined)).toEqual([]);
    expect(normalizeFavorites('focus')).toEqual([]);
    expect(normalizeFavorites({ ids: ['focus'] })).toEqual([]);
  });
});

describe('toggleFavorite', () => {
  it('appends a new pin at the end', () => {
    expect(toggleFavorite(['focus'], 'radar')).toEqual(['focus', 'radar']);
  });

  it('removes an existing pin without disturbing the rest', () => {
    expect(toggleFavorite(['focus', 'radar', 'deals'], 'radar')).toEqual([
      'focus',
      'deals',
    ]);
  });

  it('does not mutate the list it was given', () => {
    const list = ['focus'] as const;
    const before = [...list];
    toggleFavorite([...list], 'radar');
    expect([...list]).toEqual(before);
  });
});

describe('admin-only menu routes', () => {
  it('reads an owner, admin or org manager as a workspace admin', () => {
    expect(isWorkspaceAdmin({ account_role: 'owner' })).toBe(true);
    expect(isWorkspaceAdmin({ account_role: 'admin' })).toBe(true);
    expect(isWorkspaceAdmin({ account_role: 'agent' })).toBe(false);
    expect(isWorkspaceAdmin({ account_role: 'viewer' })).toBe(false);
    expect(isWorkspaceAdmin(null)).toBe(false);
    expect(
      isWorkspaceAdmin({ org_role: 'org_manager', account_role: 'agent' })
    ).toBe(true);
    expect(
      isWorkspaceAdmin({ org_role: 'org_member', account_role: 'admin' })
    ).toBe(false);
  });

  it('shows Connected apps and the GST certificate to admins only and leaves every other row alone', () => {
    expect(canSeeMenuRoute('connectedApps', true)).toBe(true);
    expect(canSeeMenuRoute('connectedApps', false)).toBe(false);
    const all = menuSectionsFor(true).flatMap((s) => s.ids);
    const agent = menuSectionsFor(false).flatMap((s) => s.ids);
    expect(all).toEqual(MENU_SECTIONS.flatMap((s) => s.ids));
    expect(canSeeMenuRoute('gstCertificate', true)).toBe(true);
    expect(canSeeMenuRoute('gstCertificate', false)).toBe(false);
    expect(agent).toEqual(
      all.filter((id) => id !== 'connectedApps' && id !== 'gstCertificate')
    );
  });

  it('drops a pinned admin-only row once the member is no longer an admin', () => {
    expect(
      favoriteLinks(['connectedApps', 'focus'], true).map((l) => l.id)
    ).toEqual(['connectedApps', 'focus']);
    expect(
      favoriteLinks(['connectedApps', 'focus'], false).map((l) => l.id)
    ).toEqual(['focus']);
  });
});

describe('favoriteLinks', () => {
  it('resolves pinned ids to their label and destination', () => {
    expect(favoriteLinks(['radar'], false)).toEqual([
      { id: 'radar', ...MENU_LINKS.radar },
    ]);
  });

  it('is empty when nothing is pinned', () => {
    expect(favoriteLinks([], true)).toEqual([]);
  });
});
