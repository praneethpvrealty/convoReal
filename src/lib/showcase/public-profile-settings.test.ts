import { describe, expect, it } from 'vitest';

import {
  parsePublicProfilePatch,
  PUBLIC_PROFILE_DESCRIPTION_MAX,
} from './public-profile-settings';

describe('parsePublicProfilePatch', () => {
  it('trims copy and removes duplicate or blank list entries', () => {
    expect(
      parsePublicProfilePatch({
        description: '  Independent real estate advisory  ',
        areasServed: [' Bengaluru ', '', 'bengaluru', 'Koramangala'],
        propertyExpertise: [],
      })
    ).toEqual({
      ok: true,
      value: {
        description: 'Independent real estate advisory',
        areasServed: ['Bengaluru', 'Koramangala'],
        propertyExpertise: null,
      },
    });
  });

  it('rejects invalid types, oversized copy, and more than twelve entries', () => {
    expect(parsePublicProfilePatch({ areasServed: 'Bengaluru' })).toMatchObject(
      {
        ok: false,
      }
    );
    expect(
      parsePublicProfilePatch({
        description: 'x'.repeat(PUBLIC_PROFILE_DESCRIPTION_MAX + 1),
      })
    ).toMatchObject({ ok: false });
    expect(
      parsePublicProfilePatch({
        propertyExpertise: Array.from({ length: 13 }, (_, i) => `Type ${i}`),
      })
    ).toMatchObject({ ok: false });
  });

  it('requires at least one supported field', () => {
    expect(parsePublicProfilePatch({})).toEqual({
      ok: false,
      error: 'No public profile fields were provided',
    });
  });
});

it.each(['warm-editorial', 'map-discovery', 'quiet-luxury', 'deal-floor'])(
  'accepts agency design %s',
  (showcaseStyle) => {
    expect(parsePublicProfilePatch({ showcaseStyle })).toEqual({
      ok: true,
      value: { showcaseStyle },
    });
  }
);
it('rejects unknown designs and malformed motion choices', () => {
  expect(
    parsePublicProfilePatch({ showcaseStyle: 'not-a-style' })
  ).toMatchObject({ ok: false });
  expect(parsePublicProfilePatch({ showcase3dEnabled: 'yes' })).toMatchObject({
    ok: false,
  });
});

it('[PRP-095] accepts the visitor details switch as a yes or no only', () => {
  expect(parsePublicProfilePatch({ visitorGateEnabled: true })).toEqual({
    ok: true,
    value: { visitorGateEnabled: true },
  });
  expect(parsePublicProfilePatch({ visitorGateEnabled: 'on' })).toMatchObject({
    ok: false,
  });
});
