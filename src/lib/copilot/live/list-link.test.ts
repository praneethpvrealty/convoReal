import { describe, expect, it } from 'vitest';
import { liveEntity } from './catalog';
import { liveListLink } from './list-link';

const link = (entity: string, query: Parameters<typeof liveListLink>[1]) =>
  liveListLink(liveEntity(entity)!, query);

describe('Helper Live list link', () => {
  it('[CPL-026] turns listing filters into words the inventory search reads', () => {
    expect(
      link('properties', {
        text: 'Whitefield',
        filters: { bedrooms: 3, type: 'Villa' },
      })
    ).toEqual({ params: { search: '3 BHK Villa Whitefield' }, exact: true });
  });

  it('[CPL-026] never joins two phrases the screen would match as one', () => {
    expect(
      link('properties', {
        filters: { project: 'Meridian Park', city: 'Bengaluru' },
      })
    ).toEqual({ params: { search: 'Meridian Park' }, exact: false });
    expect(link('contacts', { text: 'x'.repeat(90) }).exact).toBe(false);
  });

  it('[CPL-026] says when a filter does not carry over', () => {
    expect(link('properties', { filters: { price: { max: 1 } } }).exact).toBe(
      false
    );
    expect(link('deals', { filters: { status: 'open' } })).toEqual({
      params: {},
      exact: false,
    });
    expect(link('deals', {})).toEqual({ params: {}, exact: true });
  });

  it('[CPL-026] drops a type the inventory search would read differently', () => {
    for (const type of ['Flat/ Apartment', 'Residential Plot']) {
      expect(link('properties', { filters: { type, bedrooms: 3 } })).toEqual({
        params: { search: '3 BHK' },
        exact: false,
      });
    }
    expect(link('properties', { text: 'under 2 cr' }).exact).toBe(false);
  });
});
