import { describe, it, expect } from 'vitest';
import { propertyMapPin } from './map-links';

describe('propertyMapPin', () => {
  it('resolves link and embed from the pin the stored link carries', () => {
    const pin = propertyMapPin({
      google_map_link:
        'https://www.google.com/maps/search/?api=1&query=12.9348,77.6189',
      sublocality: 'Whitefield',
      city: 'Bengaluru',
    });
    expect(pin?.mapUrl).toBe(
      'https://www.google.com/maps/search/?api=1&query=12.9348,77.6189'
    );
    expect(pin?.embedUrl).toContain('q=12.9348,77.6189');
    expect(pin?.embedUrl).toContain('output=embed');
    expect(pin?.embedUrl).not.toContain('Whitefield');
  });

  it('falls back to the stored coordinates when there is no link', () => {
    const pin = propertyMapPin({ latitude: 12.8669, longitude: 77.5565 });
    expect(pin?.coordinates).toEqual({ latitude: 12.8669, longitude: 77.5565 });
    expect(pin?.mapUrl).toContain('12.8669,77.5565');
    expect(pin?.embedUrl).toContain('12.8669,77.5565');
  });

  it('keeps the stored short link as the link that opens', () => {
    // The columns beside an unreadable short link may only hold a
    // geocode of the address, so the saved pin stays authoritative.
    const pin = propertyMapPin({
      google_map_link: 'https://maps.app.goo.gl/abcdef',
      latitude: 12.8669,
      longitude: 77.5565,
    });
    expect(pin?.mapUrl).toBe('https://maps.app.goo.gl/abcdef');
    expect(pin?.embedUrl).toContain('12.8669,77.5565');
  });

  it('survives a map link with malformed percent encoding', () => {
    expect(() =>
      propertyMapPin({ google_map_link: 'https://maps.google.com/maps/%' })
    ).not.toThrow();
    expect(
      propertyMapPin({ google_map_link: 'https://maps.google.com/maps/%' })
        ?.mapUrl
    ).toBe('https://maps.google.com/maps/%');
  });

  it('keeps a short link openable when nothing else is known', () => {
    const pin = propertyMapPin({
      google_map_link: 'https://maps.app.goo.gl/abcdef',
    });
    expect(pin?.mapUrl).toBe('https://maps.app.goo.gl/abcdef');
    expect(pin?.embedUrl).toBeNull();
  });

  it('searches the address when there is no pin at all', () => {
    const pin = propertyMapPin({
      location: '5th Main',
      sublocality: 'HSR Layout',
    });
    expect(pin?.mapUrl).toContain('5th%20Main%2C%20HSR%20Layout');
    expect(pin?.embedUrl).toContain('output=embed');
  });

  it('returns null when the property has no location of any kind', () => {
    expect(propertyMapPin({})).toBeNull();
  });
});

describe('propertyMapPin on a stored directions link', () => {
  const origin = '12.9001,77.5001';
  const destination = { latitude: 13.1002, longitude: 77.7002 };
  const destinationPair = '13.1002,77.7002';
  const midpoint = '@12.9501,77.6001,11z';
  const routes = {
    'two coordinate waypoints': `https://www.google.com/maps/dir/${origin}/${destinationPair}`,
    'two coordinate waypoints and a viewport': `https://www.google.com/maps/dir/${origin}/${destinationPair}/${midpoint}`,
    'a named destination with place data': `https://www.google.com/maps/dir/${origin}/Synthetic+Layout/${midpoint}/data=!4m10!4m9!1m1!4e1!1m5!1m4!1s0x1:0x2!8m2!3d13.1002!4d77.7002!3e0`,
    'two named waypoints': `https://www.google.com/maps/dir/Synthetic+Start/Synthetic+Layout/${midpoint}/data=!4m14!4m13!1m5!1m1!1s0x1!2m2!1d77.5001!2d12.9001!1m5!1m1!1s0x2!2m2!1d77.7002!2d13.1002!3e0`,
    'a saddr and daddr query': `https://maps.google.com/maps?saddr=${origin}&daddr=${destinationPair}`,
  };

  for (const [name, google_map_link] of Object.entries(routes)) {
    it(`[PRP-042] pins the destination of ${name}`, () => {
      const pin = propertyMapPin({ google_map_link });
      expect(pin?.coordinates).toEqual(destination);
      expect(pin?.mapUrl).toBe(
        `https://www.google.com/maps/search/?api=1&query=${destinationPair}`
      );
    });
  }

  it('[PRP-042] uses the listing columns when the route names no point', () => {
    const pin = propertyMapPin({
      google_map_link: `https://www.google.com/maps/dir/${origin}/Synthetic+Layout/${midpoint}`,
      ...destination,
    });
    expect(pin?.coordinates).toEqual(destination);
  });
});

describe('propertyMapPin coordinate handling', () => {
  it('reads numeric text columns as numbers', () => {
    expect(
      propertyMapPin({ latitude: '12.9001', longitude: '77.5001' })?.coordinates
    ).toEqual({ latitude: 12.9001, longitude: 77.5001 });
  });

  it('gives no pin for a missing, zero, unreadable or out-of-range pair', () => {
    for (const pair of [
      { latitude: 12.9001, longitude: null },
      { latitude: 0, longitude: 0 },
      { latitude: 'north', longitude: '77.5001' },
      { latitude: 95, longitude: 200 },
    ]) {
      expect(propertyMapPin(pair)).toBeNull();
    }
  });
});
