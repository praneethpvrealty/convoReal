import { describe, expect, it } from 'vitest';

import {
  holdsDevicePosition,
  nearSearchParams,
  PROPERTY_SEARCH_PATH,
  propertyListRequest,
} from './near-search-request';

const near =
  'page=0&search=lake+view&near_lat=12.34&near_lng=56.78&radius_km=5';

describe('[PRP-105] propertyListRequest', () => {
  it('puts a near search in the body and nothing in the URL', () => {
    const { path, init } = propertyListRequest(new URLSearchParams(near), {
      'x-inventory-sync': 'client',
    });
    expect(path).toBe(PROPERTY_SEARCH_PATH);
    expect(path).not.toContain('?');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      'x-inventory-sync': 'client',
      'Content-Type': 'application/json',
    });
    expect(nearSearchParams(JSON.parse(init.body!))!.toString()).toBe(near);
  });

  it('leaves every other list a GET with its filters in the URL', () => {
    expect(
      propertyListRequest(new URLSearchParams('page=0&search=villa'))
    ).toEqual({
      path: '/api/properties?page=0&search=villa',
      init: { headers: {} },
    });
  });
});

describe('[PRP-105] holdsDevicePosition', () => {
  it.each([
    [
      'a phone position',
      ['properties', '', { latitude: 12.34, longitude: 56.78 }],
    ],
    ['a position in a query string', ['inventory', 'list', near]],
  ])('is true for %s', (_what, key) => {
    expect(holdsDevicePosition(key)).toBe(true);
  });

  it.each([
    [
      'a picked place',
      ['properties', { latitude: 12.34, longitude: 56.78, place_id: 'p' }],
    ],
    ['a picked place in a query string', ['list', `${near}&near_place_id=p`]],
    ['no position', ['properties', '', null, ['Testnagar'], false]],
    ['a plain list', ['inventory', 'list', 'page=0&search=villa']],
  ])('is false for %s', (_what, key) => {
    expect(holdsDevicePosition(key)).toBe(false);
  });
});
