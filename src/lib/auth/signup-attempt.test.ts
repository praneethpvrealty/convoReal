import { describe, it, expect } from 'vitest';

import { parseSignupSource, signupGate } from './signup-attempt';

describe('signupGate', () => {
  it('files a visitor with no token as the waitlist wall', () => {
    expect(
      signupGate({ betaToken: null, inviteToken: null, bypassGate: false })
    ).toBe('no_invite');
  });

  it('separates a beta seat from a team invite', () => {
    expect(
      signupGate({ betaToken: 'abc', inviteToken: null, bypassGate: false })
    ).toBe('beta');
    expect(
      signupGate({ betaToken: null, inviteToken: 'xyz', bypassGate: false })
    ).toBe('team_invite');
  });

  it('reads the escape hatch as its own door, not as a wall', () => {
    expect(
      signupGate({ betaToken: null, inviteToken: null, bypassGate: true })
    ).toBe('bypass');
  });

  it('prefers a real token over the escape hatch', () => {
    expect(
      signupGate({ betaToken: 'abc', inviteToken: null, bypassGate: true })
    ).toBe('beta');
    expect(
      signupGate({ betaToken: null, inviteToken: 'xyz', bypassGate: true })
    ).toBe('team_invite');
  });

  it('prefers a beta seat over a team invite when both are present', () => {
    expect(
      signupGate({ betaToken: 'abc', inviteToken: 'xyz', bypassGate: false })
    ).toBe('beta');
  });
});

describe('parseSignupSource [ACC-015]', () => {
  it('reads the campaign tags the showcase footer link carries', () => {
    expect(
      parseSignupSource(
        '?utm_source=showcase&utm_medium=portal_footer&utm_campaign=own_portal',
        'https://aryavarta.convoreal.com/',
        'www.convoreal.com'
      )
    ).toEqual({
      utmSource: 'showcase',
      utmMedium: 'portal_footer',
      utmCampaign: 'own_portal',
      sourceHost: 'aryavarta.convoreal.com',
    });
  });

  it('keeps only the host of the referring page', () => {
    expect(
      parseSignupSource(
        '',
        'https://l.instagram.com/?u=secret&phone=919999999999',
        'www.convoreal.com'
      ).sourceHost
    ).toBe('l.instagram.com');
  });

  it('records nothing for an untagged visit from our own pages', () => {
    expect(
      parseSignupSource(
        '?beta=abc',
        'https://www.convoreal.com/pricing',
        'www.convoreal.com'
      )
    ).toEqual({
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      sourceHost: null,
    });
    expect(parseSignupSource('', '', 'www.convoreal.com').sourceHost).toBe(
      null
    );
    expect(
      parseSignupSource('', 'not a url', 'www.convoreal.com').sourceHost
    ).toBe(null);
  });

  it('caps a tag at 100 characters', () => {
    expect(
      parseSignupSource(
        `?utm_source=${'x'.repeat(500)}`,
        '',
        'www.convoreal.com'
      ).utmSource
    ).toHaveLength(100);
  });
});
